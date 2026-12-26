/**
 * @name 搜剧AI
 * @version 1.1.3
 * @description OmniBox Spider for bpzhe.com / souju.ai（搜剧AI，React SPA /v1 JSON API）；修复获取不到数据：优先非 CloudFront 的 souju.ai 镜像池（避开宿主网络到 CloudFront 拦截）+原生 https 与 OmniBox.request 双通道、自动从线上 movie-card-runtime chunk 刷新签名版本；全通道失败时抛出带各通道具体错误码/状态码的 __fatal 异常（不再假报“执行成功 0 条”）；home/category/search 走 /v1/browse/catalog，detail 走 /v1/catalog/{id}；默认启用「自动优选」线路：每次播放并发竞速实测各线路 m3u8 最快可用者并跳转，另保留少量备选线路（SOUJIAI_AUTO_LINE=0 恢复全部线路）；跳过 resolve_ticket 等级锁，全锁时回落播放页 parse:1
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/搜剧AI.js

const OmniBox = (function () { try { return require('omnibox_sdk'); } catch (_) { return { log(l, m) { try { process.stderr.write("[" + l + "] " + m + "\n"); } catch (_) { } } }; } })();
const runner = (function () { try { return require('spider_runner'); } catch (_) { return { run() { } }; } })();

const crypto = require('crypto');
const http = require('http');
const https = require('https');
const zlib = require('zlib');

const SITE = "https://www.bpzhe.com";
const DEFAULT_HOSTS = ["https://souju.ai", "https://www.souju.ai", "https://bpzhe.com", "https://www.bpzhe.com", "https://souju29.com", "https://www.souju29.com"];
const REQ_TIMEOUT = Number(process.env.SOUJIAI_TIMEOUT || 8000);
const RACE_TIMEOUT = Number(process.env.SOUJIAI_RACE_TIMEOUT || 10000);
const RACE_CONCURRENCY = Math.max(2, Number(process.env.SOUJIAI_RACE_CONCURRENCY || 10));
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

// 站点请求签名常量（取自前端 movie-card-runtime chunk 的 yc() 函数）
const SIGN_KEY = "f39d73aa7a6426203cdee1ef17b31d3b7ea8c23f4c59c62a3a8aa0f39ee5e79d";
const CLIENT_NAME = "movie-search-frontend";
const CLIENT_VERSION = "1.0.0";
const BUILD_VERSION = "20261129T152149Z-0bd847a53fa2-0bd847a53fa2";
const PROTOCOL_VERSION = "2026-07-05.library-v2.playback-v1";

const PAGE_SIZE = 20;
const EPISODE_LIMIT = 500;

// 全局日志规则：主链路必须调用 OmniBox.log（终端调试面板只采集它）；同时写 stderr 供本地诊断。绝不写 stdout。
function log(level, msg) {
  const line = "[搜剧AI][" + level + "] " + msg;
  try { process.stderr.write(line + "\n"); } catch (_) { }
  try { Promise.resolve(OmniBox.log(level, line)).catch(function () { }); } catch (_) { }
}

function b64(s) { return Buffer.from(String(s), "utf8").toString("base64"); }
function unb64(s) { try { return Buffer.from(String(s), "base64").toString("utf8"); } catch (_) { return ""; } }

function safeJson(text) { try { return JSON.parse(text); } catch (_) { return null; } }

// ===== 签名与请求 =====
function signedHeaders(path, base) {
  const origin = String(base || SITE).replace(/\/+$/, "");
  let hostName = origin.replace(/^https?:\/\//i, "");
  try { hostName = new URL(origin).host; } catch (_) {}
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(16).toString('hex');
  const message = "GET\n" + path + "\n" + ts + "\n" + nonce;
  const signature = crypto.createHmac('sha256', creds.signKey).update(message, 'utf8').digest('hex');
  return {
    "Accept": "application/json",
    "User-Agent": UA,
    "Origin": origin,
    "Referer": origin + "/",
    "x-ai-movie-timestamp": ts,
    "x-ai-movie-nonce": nonce,
    "x-ai-movie-signature": signature,
    "x-ai-movie-client-name": creds.clientName,
    "x-ai-movie-client-version": creds.clientVersion,
    "x-ai-movie-build-version": creds.buildVersion,
    "x-ai-movie-protocol-version": creds.protocolVersion,
    "x-ai-movie-site-host": hostName
  };
}

const creds = {
  signKey: SIGN_KEY,
  clientName: CLIENT_NAME,
  clientVersion: CLIENT_VERSION,
  buildVersion: BUILD_VERSION,
  protocolVersion: PROTOCOL_VERSION,
  at: 0
};

function getHostPool() {
  const envList = String(process.env.SOUJIAI_HOSTS || process.env.SOUJIAI_HOST || process.env.SITE_API || "")
    .split(",").map(function (x) { return x.trim(); }).filter(function (x) { return /^https?:\/\//i.test(x); });
  const pool = envList.concat(DEFAULT_HOSTS).map(function (x) { return x.replace(/\/+$/, ""); });
  return pool.filter(function (x, i) { return pool.indexOf(x) === i; });
}
let preferredBase = getHostPool()[0] || SITE;

function buildPath(path, params) {
  if (!params) return path;
  const parts = [];
  Object.keys(params).forEach(function (k) {
    const v = params[k];
    if (v === undefined || v === null || v === "") return;
    parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(v)));
  });
  return parts.length ? path + "?" + parts.join("&") : path;
}

// 原生 https/http 直连：完整透传自定义签名头、精确保持 query 顺序与编码，并跟随 3xx + 解压。
function nativeGet(urlStr, headers, timeoutMs, redirects) {
  const red = redirects || 0;
  return new Promise(function (resolve, reject) {
    let u;
    try { u = new URL(urlStr); } catch (e) { reject(e); return; }
    const mod = u.protocol === "https:" ? https : http;
    if (!mod || typeof mod.request !== "function") { reject(new Error("native " + u.protocol + " 不可用")); return; }
    const h = Object.assign({ "Accept-Encoding": "gzip" }, headers || {});
    const req = mod.request(u, {
      method: "GET",
      headers: h,
      rejectUnauthorized: false,
      timeout: timeoutMs || REQ_TIMEOUT
    }, function (res) {
      const st = res.statusCode || 0;
      const loc = res.headers && res.headers.location;
      if (st >= 300 && st < 400 && loc && red < 5) {
        res.resume();
        resolve(nativeGet(new URL(loc, urlStr).href, headers, timeoutMs, red + 1));
        return;
      }
      const chunks = [];
      res.on("data", function (c) { chunks.push(c); });
      res.on("end", function () {
        let buf = Buffer.concat(chunks);
        try {
          const enc = String(res.headers["content-encoding"] || "").toLowerCase();
          if (enc.indexOf("gzip") >= 0) buf = zlib.gunzipSync(buf);
          else if (enc.indexOf("br") >= 0) buf = zlib.brotliDecompressSync(buf);
          else if (enc.indexOf("deflate") >= 0) buf = zlib.inflateSync(buf);
        } catch (_) {}
        resolve({ statusCode: st, headers: res.headers || {}, body: buf.toString("utf8"), url: urlStr });
      });
    });
    req.on("timeout", function () { req.destroy(new Error("timeout " + (timeoutMs || REQ_TIMEOUT) + "ms")); });
    req.on("error", reject);
    req.end();
  });
}

async function sdkGet(urlStr, headers, redirectLeft) {
  const res = await OmniBox.request(urlStr, { method: "GET", headers: headers, timeout: REQ_TIMEOUT });
  const status = res && (res.statusCode || res.status);
  const hdrs = (res && res.headers) || {};
  let body = "";
  if (res && res.body != null) body = Buffer.isBuffer(res.body) ? res.body.toString("utf8") : String(res.body);
  else if (res && res.data != null) body = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
  if (status >= 300 && status < 400 && (hdrs.location || hdrs.Location) && (redirectLeft == null ? 3 : redirectLeft) > 0) {
    const next = new URL(hdrs.location || hdrs.Location, urlStr).href;
    return sdkGet(next, headers, (redirectLeft == null ? 3 : redirectLeft) - 1);
  }
  return { statusCode: status, headers: hdrs, body: body, url: urlStr };
}

async function refreshCreds(force) {
  const now = Date.now();
  if (!force && creds.at && now - creds.at < 30 * 60 * 1000) return;
  const pool = getHostPool();
  for (const base of pool) {
    try {
      const homeRes = await nativeGet(base + "/", { "User-Agent": UA, "Accept": "text/html" }, 8000);
      if (homeRes.statusCode !== 200) continue;
      const m = homeRes.body.match(/\/assets\/movie-card-runtime-[A-Za-z0-9_-]+\.js/);
      if (!m) continue;
      const jsRes = await nativeGet(base + m[0], { "User-Agent": UA, "Referer": base + "/" }, 8000);
      if (jsRes.statusCode !== 200) continue;
      const js = jsRes.body;
      let changed = false;
      const headM = js.match(/\bic="([^"]+)",\s*sc="([^"]+)",\s*lc="([^"]+)",\s*cc="([^"]+)"/) ||
        js.match(/"([^"]+)",\s*[a-z]{2}="([^"]+)",\s*lc="([^"]+)",\s*cc="([^"]+)"/);
      const lcM = js.match(/[,;\s]lc="([^"]+)"/);
      const ccM = js.match(/[,;\s]cc="([^"]*library-v2[^"]*)"/);
      const scM = js.match(/[,;\s]sc="([^"]+)"/);
      const icM = js.match(/[,;\s]ic="([^"]+)"/);
      const keyM = js.match(/x-ai-movie-signature[\s\S]{0,600}?="([0-9a-f]{64})"/) || js.match(/="([0-9a-f]{64})"/);
      if (keyM && keyM[1]) { creds.signKey = keyM[1]; changed = true; }
      if (headM) {
        creds.clientName = headM[1]; creds.clientVersion = headM[2];
        creds.buildVersion = headM[3]; creds.protocolVersion = headM[4]; changed = true;
      } else {
        if (icM) { creds.clientName = icM[1]; changed = true; }
        if (scM) { creds.clientVersion = scM[1]; changed = true; }
        if (lcM) { creds.buildVersion = lcM[1]; changed = true; }
        if (ccM) { creds.protocolVersion = ccM[1]; changed = true; }
      }
      if (changed) {
        creds.at = now;
        log("info", "凭证刷新成功 build=" + creds.buildVersion + " proto=" + creds.protocolVersion);
      }
      return;
    } catch (e) {
      log("warn", "凭证刷新尝试失败 " + base + " " + (e && e.message));
    }
  }
}

function orderedBases() {
  const pool = getHostPool();
  const out = [];
  [preferredBase].concat(pool).forEach(function (b) { if (b && out.indexOf(b) < 0) out.push(b); });
  return out.slice(0, 4);
}

// 双通道 apiGet：原生 https 优先（保签名头），失败/非 200 回退 OmniBox.request；401 时刷新线上版本常量重试一次。
function shortErr(e) {
  const m = String((e && e.message) || e || "err");
  return m.slice(0, 70);
}

// 双通道 apiGet：原生 https 优先（保签名头），失败/非 200 回退 OmniBox.request。
// 全通道失败时：业务 4xx（400/404/422，服务器可达但参数/单集 token 问题）返回 null；
// 网络故障/401/403/5xx 则抛出 __fatal（带各通道失败明细），让宿主日志直接显示真因，而非假报“执行成功 0 条”。
async function apiGet(path, params, label) {
  const full = buildPath(path, params);
  const errs = [];
  let sawAuthOrServerErr = false;
  let sawBusiness4xx = false;
  let sawGeoBlock = false;

  for (let round = 0; round < 2; round++) {
    const bases = orderedBases();
    for (const base of bases) {
      const url = base + full;
      const headers = signedHeaders(full, base);
      const hostLabel = base.replace(/^https?:\/\//i, "");
      const attempts = [
        { name: "native", fn: function () { return nativeGet(url, headers, REQ_TIMEOUT); } },
        { name: "sdk", fn: function () { return sdkGet(url, headers); } }
      ];
      for (const att of attempts) {
        let res = null;
        try {
          res = await att.fn();
        } catch (e) {
          const em = shortErr(e);
          errs.push(att.name + "@" + hostLabel + ":" + em);
          log("warn", (label || path) + " " + att.name + "@" + hostLabel + " 异常 " + em);
          continue;
        }
        const st = res && res.statusCode;
        const body = res && res.body;
        if (st === 200) {
          const json = safeJson(body);
          if (json) {
            preferredBase = base;
            return json;
          }
          errs.push(att.name + "@" + hostLabel + ":非JSON");
          log("error", (label || path) + " " + att.name + " JSON 解析失败 " + String(body || "").slice(0, 120));
          continue;
        }
        const geoBlocked = st === 403 && /unavailable from your region|block access from your country/i.test(String(body || ""));
        if (geoBlocked) sawGeoBlock = true;
        errs.push(att.name + "@" + hostLabel + ":" + (geoBlocked ? "地区封禁(403)" : "HTTP" + st + (st === 401 || st === 403 ? "(" + String(body || "").slice(0, 40).replace(/[\r\n{}"]/g, "") + ")" : "")));
        log("warn", (label || path) + " " + att.name + "@" + hostLabel + " HTTP " + st + " " + String(body || "").slice(0, 120));
        if (st === 401 || st === 403 || st === 408 || st === 429 || (st >= 500)) sawAuthOrServerErr = true;
        if (st >= 400 && st < 500 && st !== 401 && st !== 403 && st !== 408 && st !== 429) sawBusiness4xx = true;
        // 401/403 多为签名头被拒/被网关拦截，跳到下一通道或域名即可
      }
    }
    if (!sawAuthOrServerErr) break; // 纯网络连接失败（DNS/超时/RST）刷版本头无用，直接快速失败
    if (round === 0) {
      await refreshCreds(true);
    }
  }

  if (sawBusiness4xx && !sawAuthOrServerErr) {
    return null;
  }
  const trail = errs.slice(0, 10).join(" | ").slice(0, 680);
  const geoHint = sawGeoBlock ? "【该站封禁境外 IP，请将 souju.ai / bpzhe.com 设为直连（不走国外代理/翻墙节点）】" : "";
  const fatalErr = new Error(geoHint + "搜剧AI 接口请求失败(" + (label || path) + ")：" + (trail || "无可用通道"));
  fatalErr.__fatal = true;
  log("error", fatalErr.message);
  throw fatalErr;
}

// ===== 字段映射 =====
function pickPoster(card) {
  const p = card && card.poster_url;
  if (p && typeof p === "string" && p.indexOf("http") === 0) return p;
  return "";
}

function toVodItem(card) {
  return {
    vod_id: String(card.id || ""),
    vod_name: String(card.title || ""),
    vod_pic: pickPoster(card),
    vod_remarks: String(card.remarks || ""),
    type_name: String(card.content_kind || "")
  };
}

function cardsToItems(cards) {
  const out = [];
  const seen = {};
  (cards || []).forEach(function (c) {
    if (!c || !c.id || seen[c.id]) return;
    seen[c.id] = 1;
    out.push(toVodItem(c));
  });
  return out;
}

// ===== 分类常量 =====
const KINDS = [
  { type_id: "recommend", type_name: "AI找剧" },
  { type_id: "updates", type_name: "最近更新" },
  { type_id: "movie", type_name: "电影" },
  { type_id: "series", type_name: "电视剧" },
  { type_id: "anime", type_name: "动漫" },
  { type_id: "variety", type_name: "综艺" },
  { type_id: "short_drama", type_name: "短剧" }
];

const REAL_KINDS = ["movie", "series", "anime", "variety", "short_drama"];

// 兜底筛选（bootstrap 拉取失败时使用）
const FALLBACK_FILTERS = [
  { key: "genre", name: "分类", value: [{ name: "全部", value: "" }] },
  { key: "area", name: "地区", value: [
    { name: "全部", value: "" }, { name: "大陆", value: "中国大陆" }, { name: "香港", value: "中国香港" },
    { name: "台湾", value: "中国台湾" }, { name: "日本", value: "日本" }, { name: "韩国", value: "韩国" },
    { name: "欧美", value: "欧美" }
  ] },
  { key: "year", name: "年份", value: [
    { name: "全部", value: "" }, { name: "2026", value: "2026" }, { name: "2025", value: "2025" },
    { name: "2024", value: "2024" }, { name: "2023", value: "2023" }
  ] },
  { key: "sort", name: "排序", value: [
    { name: "最热", value: "heat_desc" }, { name: "最新", value: "updated_desc" }
  ] }
];

let bootstrapCache = { at: 0, data: null };

async function getBootstrap() {
  const now = Date.now();
  const ttl = bootstrapCache.data ? 10 * 60 * 1000 : 60 * 1000;
  if (bootstrapCache.at && now - bootstrapCache.at < ttl) return bootstrapCache.data;
  let json = null;
  try { json = await apiGet("/v1/runtime/bootstrap", null, "bootstrap"); } catch (_) { json = null; }
  if (!json) {
    bootstrapCache = { at: now, data: bootstrapCache.data || null };
    return bootstrapCache.data;
  }
  bootstrapCache = { at: now, data: json };
  return json;
}

// 由 bootstrap 的 catalog_ui.catalogs 生成 filters
async function buildFilters(kind) {
  const boot = await getBootstrap();
  const catalogs = boot && boot.catalog_ui && boot.catalog_ui.catalogs;
  if (!Array.isArray(catalogs)) return FALLBACK_FILTERS;
  const cat = catalogs.filter(function (c) { return c && c.kind === kind; })[0];
  if (!cat || !Array.isArray(cat.rows)) return FALLBACK_FILTERS;

  const out = [];
  cat.rows.forEach(function (row) {
    if (!row || !row.key || !Array.isArray(row.options)) return;
    const opts = [{ name: "全部", value: "" }];
    row.options.forEach(function (o) {
      if (!o || !o.enabled === false) return;
      const params = o.params || {};
      // year 行的 params 可能是 year / year_lte / year_gte，统一取第一个值
      const pk = Object.keys(params)[0];
      const pv = pk ? params[pk] : o.key;
      if (pk === "year_lte" || pk === "year_gte") {
        // 区间型年份单独用组合值表达，这里只保留可直接用的单值年份
        return;
      }
      opts.push({ name: String(o.label || o.key), value: String(pv || "") });
    });
    if (opts.length > 1) out.push({ key: row.key, name: row.label || row.key, value: opts });
  });
  return out.length ? out : FALLBACK_FILTERS;
}

function normalizeFilters(params) {
  let raw = params && (params.filters || params.extend || params.ext);
  if (!raw) return {};
  if (typeof raw === "string") {
    const parsed = safeJson(raw);
    if (parsed && typeof parsed === "object") raw = parsed;
    else return {};
  }
  if (typeof raw !== "object") return {};
  const allowed = ["genre", "area", "language", "year", "year_gte", "year_lte", "status", "orientation", "sort"];
  const out = {};
  allowed.forEach(function (k) {
    const v = raw[k];
    if (v === undefined || v === null || v === "") return;
    out[k] = String(v);
  });
  return out;
}

// ===== home =====
async function home(params, context) {
  log("info", "home 入口 params=" + JSON.stringify(params || {}));
  const classList = KINDS.map(function (k) { return { type_id: k.type_id, type_name: k.type_name }; });
  const filterMap = {};
  filterMap["recommend"] = [];
  filterMap["updates"] = [{ key: "sort", name: "排序", value: [{ name: "最新", value: "updated_desc" }, { name: "最热", value: "heat_desc" }] }];
  for (const k of REAL_KINDS) {
    filterMap[k] = await buildFilters(k);
  }

  // 推荐位：五个真实分类各取一页，轮转交错
  const buckets = [];
  const results = await Promise.all(REAL_KINDS.map(function (kind) {
    return apiGet("/v1/browse/catalog", { kind: kind, sort: "heat_desc", page: 1, limit: PAGE_SIZE }, "home/" + kind);
  }));
  results.forEach(function (j) {
    if (j && Array.isArray(j.cards)) buckets.push(cardsToItems(j.cards));
  });
  const list = [];
  const seen = {};
  let idx = 0;
  let added = true;
  while (added && list.length < 30) {
    added = false;
    for (const b of buckets) {
      const it = b[idx];
      if (!it) continue;
      added = true;
      if (seen[it.vod_id]) continue;
      seen[it.vod_id] = 1;
      list.push(it);
      if (list.length >= 30) break;
    }
    idx += 1;
  }

  log("info", "home 返回 class=" + classList.length + " list=" + list.length + " 来源分类=" + buckets.length);
  return { class: classList, filters: filterMap, list: list };
}

// ===== category =====
async function category(params, context) {
  const typeId = String((params && (params.type_id || params.categoryId || params.category_id)) || "recommend");
  const page = Math.max(1, parseInt((params && (params.page || params.pg)) || "1", 10) || 1);
  const extra = normalizeFilters(params);
  log("info", "category 入口 type_id=" + typeId + " page=" + page + " filters=" + JSON.stringify(extra));

  // 聚合/更新：跨多个 kind 轮转
  if (typeId === "recommend" || typeId === "updates") {
    const sort = extra.sort || (typeId === "updates" ? "updated_desc" : "heat_desc");
    const results = await Promise.all(REAL_KINDS.map(function (kind) {
      return apiGet("/v1/browse/catalog", { kind: kind, sort: sort, page: page, limit: PAGE_SIZE }, "category/" + kind);
    }));
    const buckets = [];
    let hasMore = false;
    results.forEach(function (j) {
      if (!j) return;
      if (j.pagination && j.pagination.has_more) hasMore = true;
      if (Array.isArray(j.cards)) buckets.push(cardsToItems(j.cards));
    });
    const list = [];
    const seen = {};
    let idx = 0;
    let added = true;
    while (added) {
      added = false;
      for (const b of buckets) {
        const it = b[idx];
        if (!it) continue;
        added = true;
        if (seen[it.vod_id]) continue;
        seen[it.vod_id] = 1;
        list.push(it);
      }
      idx += 1;
    }
    log("info", "category 聚合返回 type=" + typeId + " list=" + list.length + " hasMore=" + hasMore);
    return { page: page, pagecount: hasMore ? page + 1 : page, list: list };
  }

  const kind = REAL_KINDS.indexOf(typeId) >= 0 ? typeId : "movie";
  const query = Object.assign({ kind: kind, page: page, limit: PAGE_SIZE }, extra);
  if (!query.sort) query.sort = "heat_desc";
  const json = await apiGet("/v1/browse/catalog", query, "category/" + kind);
  if (!json) {
    log("warn", "category 请求失败，返回空");
    return { page: page, pagecount: page, list: [] };
  }
  const pag = json.pagination || {};
  const list = cardsToItems(json.cards);
  const hasMore = !!pag.has_more;
  log("info", "category 返回 kind=" + kind + " list=" + list.length + " total=" + pag.total + " hasMore=" + hasMore);
  return { page: page, pagecount: hasMore ? page + 1 : page, list: list };
}

// ===== search =====
async function search(params, context) {
  const keyword = String((params && (params.keyword || params.wd || params.q)) || "").trim();
  const page = Math.max(1, parseInt((params && (params.page || params.pg)) || "1", 10) || 1);
  log("info", "search 入口 keyword=" + keyword + " page=" + page);
  if (!keyword) return { page: 1, pagecount: 1, list: [] };

  const json = await apiGet("/v1/browse/catalog", { q: keyword, page: page, limit: PAGE_SIZE }, "search");
  if (!json) {
    log("warn", "search 请求失败，返回空");
    return { page: page, pagecount: page, list: [] };
  }
  const list = cardsToItems(json.cards);
  const pag = json.pagination || {};
  const hasMore = !!pag.has_more;
  log("info", "search 返回 keyword=" + keyword + " list=" + list.length + " total=" + pag.total + " hasMore=" + hasMore);
  return { page: page, pagecount: hasMore ? page + 1 : page, list: list };
}

// ===== 线路判定 =====
// 只有 url 是 http(s) 直链、且不是 resolve_ticket（需登录/等级）、不是站内 player 中转的线路才能直连播放。
function usableLine(lo) {
  if (!lo) return false;
  if (!lo.url || typeof lo.url !== "string") return false;
  if (!/^https?:\/\//i.test(lo.url)) return false;
  if (lo.url_kind === "resolve_ticket" || lo.resolve_required) return false;
  if (lo.url.indexOf("/__react-player-target") >= 0) return false;
  return true;
}

// 分页把全部分集拉齐（服务端 episode_limit 上限 500，超出要 episode_offset 翻页）
async function fetchAllEpisodes(vid) {
  const all = [];
  let offset = 0;
  for (let guard = 0; guard < 60; guard++) {
    const path = "/v1/catalog/" + encodeURIComponent(vid);
    const json = await apiGet(path, { episodes: "window", episode_limit: EPISODE_LIMIT, episode_offset: offset }, "detail/ep" + offset);
    if (!json) break;
    if (!guard) {
      // 首次顺带把详情主体带回去
      var meta = json;
    }
    const eps = Array.isArray(json.episodes) ? json.episodes : [];
    eps.forEach(function (e) { all.push(e); });
    const pg = json.episode_pagination || {};
    if (!pg.has_more || !eps.length) break;
    const next = typeof pg.next_offset === "number" ? pg.next_offset : offset + eps.length;
    if (next <= offset) break;
    offset = next;
  }
  return { meta: meta || null, episodes: all };
}

// 挑若干集探测线路（某些剧整条线路是等级锁 resolve_ticket，需换集/换位置才能凑出可用线路）
function sampleEpisodes(episodes, count) {
  const withToken = episodes.filter(function (e) { return e && e.token; });
  if (!withToken.length) return [];
  const n = withToken.length;
  const idxs = [];
  const want = Math.min(count || 5, n);
  if (want === 1) return [withToken[0]];
  for (let i = 0; i < want; i++) {
    const pos = Math.floor((i * (n - 1)) / (want - 1));
    if (idxs.indexOf(pos) < 0) idxs.push(pos);
  }
  return idxs.map(function (p) { return withToken[p]; });
}

async function probeLines(episodes, maxProbe) {
  const labels = [];
  const picks = sampleEpisodes(episodes, maxProbe || 5);
  for (const ep of picks) {
    const resolved = await apiGet("/v1/playback/resolve/" + encodeURIComponent(ep.token), null, "detail/resolve");
    const list = resolved && Array.isArray(resolved.line_options) ? resolved.line_options : [];
    const usable = list.filter(usableLine);
    usable.forEach(function (lo) {
      const label = String(lo.label || lo.display_label || "线路");
      if (labels.indexOf(label) < 0) labels.push(label);
    });
    if (labels.length >= 3) break;
  }
  return labels;
}

function buildLineSources(labels, episodes, vid) {
  const sources = [];
  (labels || []).forEach(function (label) {
    const eps = [];
    (episodes || []).forEach(function (e, i) {
      if (!e) return;
      const name = String(e.title || e.display_name || ("第" + (i + 1) + "集"));
      if (!e.token) { eps.push({ name: name, playId: "" }); return; }
      eps.push({ name: name, playId: b64(JSON.stringify({ t: e.token, l: label, v: vid })) });
    });
    if (eps.length) sources.push({ name: String(label), episodes: eps });
  });
  return sources;
}

// ===== detail =====
// 线路：探测分集拿到可用 line_options，按 label 生成多条播放源；
// 每条分集的 playId 带该集的 token + 线路 label + 详情 id，play 时再 resolve 该 token 选同名线路。
function isSoujuAutoLineOn() {
  const s = process.env.SOUJIAI_AUTO_LINE;
  const v = (s !== undefined && String(s).trim() !== '') ? String(s).trim() : String(process.env.AUTO_LINE || '1').trim();
  return ['0', 'false', 'off', 'no'].indexOf(v.toLowerCase()) < 0;
}
// 开关优先级：SOUJIAI_AUTO_LINE > 全局通用 AUTO_LINE > 默认 1

async function detail(params, context) {
  const vid = String((params && (params.videoId || params.id || params.vod_id)) || "").trim();
  log("info", "detail 入口 videoId=" + vid.slice(0, 40));
  if (!vid) return { list: [] };

  const got = await fetchAllEpisodes(vid);
  const json = got.meta;
  if (!json) {
    log("error", "detail 拉取失败 videoId=" + vid.slice(0, 40));
    return { list: [] };
  }

  const episodes = got.episodes;
  log("info", "detail 拿到 标题=" + json.title + " 分集=" + episodes.length + " 总集数=" + json.episode_count);

  const lineLabels = await probeLines(episodes, 5);
  log("info", "detail 可用线路=" + JSON.stringify(lineLabels));

  const useLabels = lineLabels.length ? lineLabels : ["直连"];
  const autoEnabled = isSoujuAutoLineOn();
  const keepLines = Math.max(0, Number(process.env.SOUJIAI_KEEP_LINES || 2));
  const sources = [];
  if (autoEnabled && useLabels.length > 1) {
    const autoEps = [];
    episodes.forEach(function (e, i) {
      if (!e) return;
      const name = String(e.title || e.display_name || ("第" + (i + 1) + "集"));
      if (!e.token) { autoEps.push({ name: name, playId: "" }); return; }
      autoEps.push({ name: name, playId: b64(JSON.stringify({ a: 1, t: e.token, v: vid })) });
    });
    if (autoEps.length) sources.push({ name: "自动优选", episodes: autoEps });
    const backupLabels = useLabels.slice(0, Math.max(1, keepLines));
    log("info", "detail 启用自动优选，备选线路=" + JSON.stringify(backupLabels));
    sources.push.apply(sources, buildLineSources(backupLabels, episodes, vid));
  } else {
    sources.push.apply(sources, buildLineSources(useLabels, episodes, vid));
  }


  const vod = {
    vod_id: vid,
    vod_name: String(json.title || ""),
    vod_pic: pickPoster(json),
    vod_content: String(json.description || ""),
    vod_year: String(json.year || ""),
    vod_area: String(json.area || ""),
    vod_lang: String(json.language || ""),
    vod_remarks: String(json.remarks || json.episode_progress_text || ""),
    vod_actor: Array.isArray(json.actors) ? json.actors.join(",") : "",
    vod_director: Array.isArray(json.directors) ? json.directors.join(",") : "",
    type_name: String(json.content_kind || ""),
    vod_play_sources: sources
  };

  // 宿主 Go 端要求分集名为 string，统一归一化
  try {
    sources.forEach(function (s) {
      s.name = String(s.name || "");
      (s.episodes || []).forEach(function (ep) {
        ep.name = String(ep.name || "");
        ep.playId = ep.playId === undefined || ep.playId === null ? "" : String(ep.playId);
      });
    });
    ["vod_name", "vod_pic", "vod_content", "vod_year", "vod_area", "vod_lang", "vod_remarks", "vod_actor", "vod_director", "type_name"].forEach(function (k) {
      vod[k] = vod[k] === undefined || vod[k] === null ? "" : String(vod[k]);
    });
  } catch (e) {
    log("error", "detail 字段归一化失败 " + (e && e.message ? e.message : e));
  }

  log("info", "detail 返回 线路=" + sources.length + " 首线路分集=" + (sources[0] ? sources[0].episodes.length : 0));
  return { list: [vod] };
}

const bestLineMem = Object.create(null);

// 验证一条 m3u8 是否可用并尽量展开到媒体列表；带 Origin 检测 ACAO 决定是否可免代理直连。
async function checkLinePlayable(url, timeoutMs) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const hdr = { "User-Agent": UA, "Accept": "*/*", "Origin": preferredBase || SITE, "Referer": (preferredBase || SITE) + "/" };
  let res = null;
  try {
    res = await nativeGet(url, hdr, timeoutMs || 6000);
  } catch (_) {
    try { res = await sdkGet(url, { "User-Agent": UA }, 2); } catch (__) { return null; }
  }
  if (!res || res.statusCode !== 200 || !res.body || res.body.indexOf("#EXTM3U") < 0) return null;
  const acao = String((res.headers && (res.headers["access-control-allow-origin"] || res.headers["Access-Control-Allow-Origin"])) || "");
  const finalUrl = res.url || url;
  const text = String(res.body);
  if (text.indexOf("#EXTINF") >= 0) return { ok: true, url: finalUrl, acao: acao };

  // master m3u8：取首个子列表验证并展开
  const lines = text.split("\n").map(function (l) { return l.trim(); });
  let child = null;
  for (const l of lines) { if (l && l.charAt(0) !== "#") { child = l; break; } }
  if (!child) return { ok: true, url: finalUrl, acao: acao };
  let childUrl = finalUrl;
  try { childUrl = new URL(child, finalUrl).href; } catch (_) { return null; }
  try {
    const sub = await nativeGet(childUrl, hdr, timeoutMs || 6000);
    if (sub && sub.statusCode === 200 && sub.body && sub.body.indexOf("#EXTM3U") >= 0 && sub.body.indexOf("#EXTINF") >= 0) {
      const sacao = String((sub.headers && (sub.headers["access-control-allow-origin"] || sub.headers["Access-Control-Allow-Origin"])) || "");
      return { ok: true, url: sub.url || childUrl, acao: sacao || acao };
    }
  } catch (_) {}
  // 子列表超时但 master 可访问：退回原 master URL 交给播放器自己拉
  return { ok: true, url: finalUrl, acao: acao };
}

function raceBestLine(lineOptions, vid) {
  const seenUrl = Object.create(null);
  const list = [];
  (lineOptions || []).forEach(function (lo) {
    if (!lo || seenUrl[lo.url]) return;
    seenUrl[lo.url] = 1;
    list.push({ label: String(lo.label || lo.display_label || "线路"), url: lo.url });
  });
  const remembered = bestLineMem[vid] && (Date.now() - bestLineMem[vid].at < 30 * 60 * 1000)
    ? bestLineMem[vid].label : "";
  if (remembered) {
    list.sort(function (a, b) { return (b.label === remembered ? 1 : 0) - (a.label === remembered ? 1 : 0); });
  }
  return new Promise(function (resolve) {
    let idx = 0, active = 0, done = false;
    const timer = setTimeout(function () { done = true; resolve(null); }, RACE_TIMEOUT);
    function finish(r) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    }
    function pump() {
      if (done) return;
      if (idx >= list.length && active === 0) { finish(null); return; }
      while (!done && active < RACE_CONCURRENCY && idx < list.length) {
        const cand = list[idx++];
        active++;
        checkLinePlayable(cand.url, 6000).then(function (r) {
          active--;
          if (done) return;
          if (r && r.ok) {
            bestLineMem[vid] = { label: cand.label, at: Date.now() };
            finish({ url: r.url, acao: r.acao, label: cand.label });
          } else {
            pump();
          }
        }).catch(function () {
          active--;
          pump();
        });
      }
    }
    pump();
  });
}

// ===== play =====
async function play(params, context) {
  const raw = String((params && (params.playId || params.play_id || params.flag)) || "").trim();
  const flag = String((params && params.flag) || "搜剧AI");
  log("info", "play 入口 playId长度=" + raw.length + " flag=" + flag);

  const meta = safeJson(unb64(raw));
  if (!meta || !meta.t) {
    log("error", "play playId 解析失败");
    return { urls: [], flag: flag, header: { "User-Agent": UA }, parse: 0 };
  }

  const json = await apiGet("/v1/playback/resolve/" + encodeURIComponent(meta.t), null, "play/resolve");
  if (!json || !Array.isArray(json.line_options)) {
    log("error", "play resolve 失败，无线路");
    return { urls: [], flag: flag, header: { "User-Agent": UA }, parse: 0 };
  }

  const usable = json.line_options.filter(usableLine);
  log("info", "play resolve 线路总数=" + json.line_options.length + " 可用直链=" + usable.length + " 期望线路=" + meta.l);

  // 该集可用线路为空时，退回同一部剧的其它集再试（首集常被等级锁线路占位）
  if (!usable.length) {
    const fallbackTokens = [];
    [json.previous_episode_token, json.next_episode_token, json.current_episode && json.current_episode.next_episode_token].forEach(function (t) {
      if (t && fallbackTokens.indexOf(t) < 0) fallbackTokens.push(t);
    });
    for (const t of fallbackTokens) {
      const alt = await apiGet("/v1/playback/resolve/" + encodeURIComponent(t), null, "play/resolve/alt");
      const altUsable = alt && Array.isArray(alt.line_options) ? alt.line_options.filter(usableLine) : [];
      if (altUsable.length) {
        log("info", "play 当前集无可用线路，改用相邻集线路 " + altUsable.length + " 条");
        json.line_options = altUsable;
        break;
      }
    }
  }

  const finalUsable = json.line_options.filter(usableLine);
  if (!finalUsable.length) {
    // 全站线路都是 resolve_ticket（站点等级锁，required_level:20）时，退回播放页交给宿主嗅探
    const pageUrl = meta.v
      ? SITE + "/player/" + encodeURIComponent(meta.v)
      : SITE + "/";
    log("warn", "play 无可用直链线路（等级锁），回落播放页嗅探 " + pageUrl);
    return { urls: [{ name: "网页播放", url: pageUrl }], flag: flag, header: { "User-Agent": UA, "Referer": SITE + "/" }, parse: 1 };
  }

  // 自动优选：并发竞速实测最快可用的 m3u8 并跳转（记忆线路优先，避免不同集乱跳）
  if (meta.a) {
    const win = await raceBestLine(finalUsable, String(meta.v || ""));
    if (win) {
      const h = win.acao === "*" ? {} : { "User-Agent": UA };
      log("info", "play 自动优选命中线路=" + win.label + " url=" + win.url.slice(0, 90) + " header=" + JSON.stringify(h));
      return { urls: [{ name: win.label, url: win.url }], flag: flag, header: h, parse: 0 };
    }
    log("warn", "play 自动优选竞速超时/全失败，回退首条可用线路");
  }

  // 优先命中 detail 时那条线路名
  let chosen = finalUsable.filter(function (lo) { return String(lo.label) === String(meta.l); })[0];
  if (!chosen) chosen = finalUsable[0];

  const urls = [{ name: String(chosen.label || flag), url: chosen.url }];
  // 其余线路作为备选
  finalUsable.forEach(function (lo) {
    if (lo === chosen) return;
    if (!lo.url || lo.url === chosen.url) return;
    urls.push({ name: String(lo.label || "线路"), url: lo.url });
  });

  // master m3u8（只有 #EXT-X-STREAM-INF）跟到真正的媒体列表，避免宿主不跟随子列表
  const mediaHeader = { "User-Agent": UA };
  const expandCount = Math.min(urls.length, 3);
  for (let i = 0; i < expandCount; i++) {
    urls[i].url = await expandMaster(urls[i].url, mediaHeader, 0);
  }

  log("info", "play 返回 urls=" + urls.length + " 主线路=" + urls[0].name + " url=" + urls[0].url.slice(0, 90));
  return { urls: urls, flag: flag, header: { "User-Agent": UA }, parse: 0 };
}

// 很多源给的是 master m3u8（只有 #EXT-X-STREAM-INF + 子列表相对路径），
// 部分宿主/播放器不会二次跟随，这里脚本侧跟到真正的媒体列表（含 #EXTINF）再返回。
async function expandMaster(url, header, depth) {
  const d = depth || 0;
  if (d >= 3) return url;
  if (!/\.m3u8(\?|$)/i.test(url)) return url;
  let text = null;
  try {
    const res = await OmniBox.request(url, { method: "GET", headers: header || { "User-Agent": UA } });
    if (res && (res.statusCode === 200 || res.status === 200) && res.body) text = String(res.body);
  } catch (e) {
    return url;
  }
  if (!text) return url;
  // 已经是媒体列表，直接用
  if (text.indexOf("#EXTINF") >= 0) return url;
  if (text.indexOf("#EXT-X-STREAM-INF") < 0) return url;
  const lines = text.split("\n").map(function (l) { return l.trim(); });
  let child = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l || l.charAt(0) === "#") continue;
    child = l;
    break;
  }
  if (!child) return url;
  let next;
  try {
    next = new URL(child, url).href;
  } catch (e) {
    return url;
  }
  log("info", "play 展开 master m3u8 第" + (d + 1) + "层 -> " + next.slice(0, 90));
  return expandMaster(next, header, d + 1);
}

// play 兜底：任何异常都返回结构合法的对象，绝不让异常冒到宿主的响应解析层
async function playSafe(params, context) {
  const flag = String((params && params.flag) || "搜剧AI");
  try {
    const r = await play(params, context);
    if (r && typeof r === "object" && Array.isArray(r.urls)) {
      if (!r.header) r.header = { "User-Agent": UA };
      if (typeof r.parse !== "number") r.parse = 0;
      return r;
    }
    log("error", "play 返回结构异常，降级空结果");
  } catch (e) {
    log("error", "play 执行异常 " + (e && e.message ? e.message : e));
  }
  return { urls: [], flag: flag, header: { "User-Agent": UA }, parse: 0 };
}

module.exports = { home, category, detail, search, play: playSafe };
runner.run(module.exports);
