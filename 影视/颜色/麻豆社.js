// @name 🔞麻豆社
// @version 1.2.5
// @author omnibox-spider
// @description 麻豆社（madou.club）OmniBox 源：WordPress/Mirages 主题首页·分类·搜索·详情；详情解析 dash.madou.club/share/<id> iframe，实时取 share 页 JWT 后拼 /videos/<id>/index.m3u8，parse=0 直链播放；内置 stdout 消毒。【1.2.4】封面脚本侧内联 base64（客户端取不到 madou.club 图床）。【1.2.5】列表内联改用详情页同款原图（去 -240x180 后缀，1500x843 高清），解决主页封面糊。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/麻豆社.js

// 【环境变量】
//  MADOU_HOST        站点基址，默认 https://madou.club
//  MADOU_DASH_HOST   播放域名，默认 https://dash.madou.club
//  MADOU_UA          自定义 UA（可选，默认内置桌面 Chrome UA）
//  MADOU_TIMEOUT     页面请求超时毫秒，默认 15000
//  MADOU_CACHE_TTL   列表/详情缓存秒数，默认 300
//  MADOU_TOKEN_TTL   播放 token 进程内缓存秒数，默认 70（share 页 JWT 约 100 秒有效）
//  MADOU_COVER_INLINE 设为 0 关闭封面内联（默认开启，base64 内联绕开客户端取图失败）
//  MADOU_COVER_MAX   单张封面内联上限字节，默认 614400（600KB，覆盖绝大多数原图）
//  MADOU_COVER_CONC  封面内联并发，默认 4
//  1.2.5：列表内联改用详情页同款原图（去 -240x180 后缀，1500x843 高清），不再内联缩略图。
//         原图超限/失败时退回内联缩略图（仍可显示），最后才退回原图直链。

// OmniBox 宿主用 stdout 传 JSON 响应；部分版本 omnibox_sdk.log 会把日志写成
// JSON 字符串写进同一 stdout，Go 侧会报 cannot unmarshal string into struct。
// 这里在模块加载最早期做 stdout 消毒：日志字符串转 stderr，对象/数组响应放行。
const _origStdoutWrite = process.stdout.write.bind(process.stdout);
const _origStderrWrite = process.stderr.write.bind(process.stderr);
function _safeStderr(chunk, encoding, cb) {
  try { return _origStderrWrite(chunk, encoding, cb); } catch (_) { return true; }
}
function _installStdoutGuard() {
  if (process.stdout.__madouGuard || process.stdout.__omniStdoutGuard) return;
  process.stdout.__madouGuard = true;
  const state = { inJson: false, pending: "" };
  const parseOk = (text) => { try { JSON.parse(text); return true; } catch (_) { return false; } };
  const jsonStart = (text) => /^\{/.test(text) || /^\[\s*(?:\{|\[|"|-?\d|true|false|null|\])/.test(text);
  process.stdout.write = function (chunk, encoding, cb) {
    const text = String(chunk == null ? "" : chunk);
    if (state.inJson) {
      state.pending += text;
      if (parseOk(state.pending.trim())) { state.pending = ""; state.inJson = false; }
      return _origStdoutWrite(chunk, encoding, cb);
    }
    const trimmed = text.trim();
    if (!trimmed) return _origStdoutWrite(chunk, encoding, cb);
    let parsed;
    let complete = false;
    try { parsed = JSON.parse(trimmed); complete = true; } catch (_) {}
    if (complete) {
      if (parsed === null || ["string", "number", "boolean"].includes(typeof parsed)) {
        return _safeStderr(chunk, encoding, cb);
      }
      return _origStdoutWrite(chunk, encoding, cb);
    }
    if (jsonStart(trimmed)) {
      state.inJson = true;
      state.pending = text;
      return _origStdoutWrite(chunk, encoding, cb);
    }
    return _safeStderr(chunk, encoding, cb);
  };
}
_installStdoutGuard();

const OmniBox = (() => {
  try { return require("omnibox_sdk"); } catch (_) { return {}; }
})();
let runner;
try { runner = require("spider_runner"); } catch (_) { runner = { run() {} }; }

const http = require("http");
const https = require("https");
const zlib = require("zlib");
const crypto = require("crypto");

const PREFIX = "[madou]";
const SITE = normalizeHost(process.env.MADOU_HOST || "https://madou.club");
const DASH = normalizeHost(process.env.MADOU_DASH_HOST || "https://dash.madou.club");
const HOSTNAME = new URL(SITE).hostname;
const UA = String(process.env.MADOU_UA || process.env.SITE_UA || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36").trim();
const TIMEOUT = Math.max(3000, Number(process.env.MADOU_TIMEOUT || 15000) || 15000);
const CACHE_TTL = Math.max(30, Number(process.env.MADOU_CACHE_TTL || 300) || 300);
const TOKEN_TTL = Math.max(5, Math.min(120, Number(process.env.MADOU_TOKEN_TTL ?? 70) || 70));

/** 从 JWT payload 读 exp，返回剩余秒数；非 JWT / 解析失败返回 null */
function tokenRemainSec(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  try {
    const s = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = s + "=".repeat((4 - (s.length % 4)) % 4);
    const exp = Number(JSON.parse(Buffer.from(pad, "base64").toString("utf8")).exp);
    return Number.isFinite(exp) ? (exp * 1000 - Date.now()) / 1000 : null;
  } catch (_) { return null; }
}
/** 必须留出的开播安全余量（秒） */
const TOKEN_SAFETY_SEC = Number(process.env.MADOU_TOKEN_SAFETY || 20) || 20;

/** 日志双写：本地 stderr + 宿主面板（宿主只采集 OmniBox.log）。fire-and-forget 不拖慢 handler。 */
function _log(level, message) {
  try { process.stderr.write(`[${level}] ${PREFIX} ${message}\n`); } catch (_) {}
  try {
    if (OmniBox && typeof OmniBox.log === "function") {
      const p = OmniBox.log(level, `${PREFIX} ${message}`);
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
  } catch (_) {}
}
function logWarnIfAny(m) { _log("info", m); }
function logI(message) { _log("info", message); }
function logE(message) { _log("error", message); }

function normalizeHost(value) {
  let s = String(value || "").trim().replace(/\/+$/, "");
  if (!s) return "https://madou.club";
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  return s;
}
function absUrl(href, base = SITE) {
  try { return new URL(String(href || "").trim(), base).href; } catch (_) { return ""; }
}
function str(v) { return String(v == null ? "" : v).trim(); }
function toInt(v, d = 0) {
  const n = Number.parseInt(String(v == null ? "" : v).replace(/[^\d-]/g, ""), 10);
  return Number.isFinite(n) ? n : d;
}
function objectOf(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) return v;
  if (typeof v === "string") { try { const o = JSON.parse(v); return o && typeof o === "object" ? o : {}; } catch (_) { return {}; } }
  return {};
}
function sha1(v) { return crypto.createHash("sha1").update(String(v || "")).digest("hex"); }

function decodeHtml(v) {
  return String(v || "")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .trim();
}
function stripTags(v) {
  return decodeHtml(String(v || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " "));
}
function cleanText(v) { return stripTags(v).replace(/\s+/g, " ").trim(); }

const memCache = new Map();
async function cacheGet(key) {
  const hit = memCache.get(key);
  if (hit) {
    if (Date.now() > hit.expire) memCache.delete(key);
    else return hit.value;
  }
  try {
    if (OmniBox && typeof OmniBox.getCache === "function") {
      const v = await OmniBox.getCache(key);
      if (v != null) {
        const parsed = typeof v === "string" ? JSON.parse(v) : v;
        memCache.set(key, { value: parsed, expire: Date.now() + CACHE_TTL * 1000 });
        return parsed;
      }
    }
  } catch (_) {}
  return null;
}
async function cacheSet(key, value, ttl = CACHE_TTL) {
  memCache.set(key, { value, expire: Date.now() + Math.max(1, ttl) * 1000 });
  while (memCache.size > 200) memCache.delete(memCache.keys().next().value);
  try {
    if (OmniBox && typeof OmniBox.setCache === "function") {
      const p = OmniBox.setCache(key, JSON.stringify(value), ttl);
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
  } catch (_) {}
}

function decompress(buf, encoding) {
  const enc = String(encoding || "").toLowerCase();
  try {
    if (enc.includes("br")) return zlib.brotliDecompressSync(buf);
    if (enc.includes("gzip")) return zlib.gunzipSync(buf);
    if (enc.includes("deflate")) return zlib.inflateSync(buf);
  } catch (_) { return buf; }
  return buf;
}
const HTTPS_AGENT = new https.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 4, timeout: 60000 });
const HTTP_AGENT = new http.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 4, timeout: 60000 });

function buildHeaders(extra = {}) {
  return {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/json,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Referer": SITE + "/",
    ...extra,
  };
}
async function sdkRequest(url, options = {}) {
  if (!OmniBox || typeof OmniBox.request !== "function") return null;
  try {
    const res = await OmniBox.request(url, {
      method: options.method || "GET",
      headers: buildHeaders({ ...(options.headers || {}), "Accept-Encoding": "identity" }),
    });
    if (!res) return null;
    let body = typeof res.body === "string" ? res.body : (Buffer.isBuffer(res.body) ? res.body.toString("utf8") : "");
    if (body && body.charCodeAt(0) === 0x1f && body.charCodeAt(1) === 0x8b) {
      try { body = zlib.gunzipSync(Buffer.from(body, "binary")).toString("utf8"); } catch (_) {}
    }
    return {
      statusCode: Number(res.statusCode ?? res.status ?? 0),
      headers: res.headers || {},
      body,
      bytes: Buffer.byteLength(body),
      source: "sdk",
    };
  } catch (_) { return null; }
}
function nativeHttpGet(url, options = {}, redirectLeft = 3) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (_) { return resolve({ statusCode: 0, headers: {}, body: "", bytes: 0, error: "URL 非法", source: "native" }); }
    const mod = u.protocol === "https:" ? https : http;
    const timeout = Math.max(1000, Number(options.timeout || TIMEOUT));
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search,
      method: options.method || "GET",
      headers: buildHeaders(options.headers || {}),
      timeout,
      rejectUnauthorized: false,
      agent: u.protocol === "https:" ? HTTPS_AGENT : HTTP_AGENT,
    }, (res) => {
      const status = res.statusCode || 0;
      const loc = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && loc && redirectLeft > 0) {
        res.resume();
        const next = absUrl(loc, u.href);
        if (next) return nativeHttpGet(next, options, redirectLeft - 1).then(resolve);
      }
      const chunks = [];
      let bytes = 0;
      const maxBytes = Math.max(1024, Number(options.maxBytes || 3 * 1024 * 1024));
      res.on("data", (c) => {
        bytes += c.length;
        if (bytes <= maxBytes) chunks.push(c);
      });
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({
          statusCode: status,
          headers: res.headers || {},
          body: decompress(raw, res.headers["content-encoding"]).toString("utf8"),
          bytes,
          source: "native",
        });
      });
    });
    req.on("timeout", () => { req.destroy(); resolve({ statusCode: 0, headers: {}, body: "", bytes: 0, error: `超时 ${timeout}ms`, source: "native" }); });
    req.on("error", (e) => resolve({ statusCode: 0, headers: {}, body: "", bytes: 0, error: e.message || String(e), source: "native" }));
    req.end();
  });
}
function isBlockedHtml(body) {
  const head = String(body || "").slice(0, 20000);
  return /Just a moment|cf-challenge|Attention Required|Access denied|403 Forbidden|访问验证/i.test(head);
}
async function httpGet(url, options = {}) {
  const sdk = await sdkRequest(url, options);
  if (sdk && sdk.statusCode === 200 && sdk.body && !isBlockedHtml(sdk.body)) return sdk;
  const native = await nativeHttpGet(url, options);
  return native;
}
async function getHtml(url, ttl = CACHE_TTL) {
  const key = `madou:html:${sha1(url)}`;
  const cached = await cacheGet(key);
  if (cached && typeof cached.body === "string" && cached.body) return cached.body;
  const res = await httpGet(url, { timeout: TIMEOUT });
  if (res.statusCode !== 200 || !res.body || isBlockedHtml(res.body)) {
    throw new Error(`HTTP ${res.statusCode} ${res.error || ""} src=${res.source || "?"} len=${res.body.length}`);
  }
  await cacheSet(key, { body: res.body }, ttl);
  return res.body;
}

/* ---------------- 列表解析 ---------------- */

/**
 * 站点卡片图是 -240x180 缩略图（糊）；去掉尺寸后缀取原图。
 * WordPress/Mirages 命名：xxx-240x180.jpg → xxx.jpg
 */
function upgradeCover(url) {
  const u = String(url || "").trim();
  if (!u) return u;
  // 去掉 /covers/ 路径下的 -WxH 缩略后缀取原图（实测原图 24/24 可 200 取到，1500x843）。
  // 纯字符串变换，零网络成本；只有 /covers/ 路径参与，避免误伤其它图。
  return u.replace(/(\/covers\/[^?#]*?)-\d{2,4}x\d{2,4}(\.(?:jpg|jpeg|png|webp))/i, "$1$2");
}

/* ---------------- 封面内联（绕开客户端二次取图失败） ---------------- */
// 客户端/宿主与脚本网络出口不同：脚本侧取 madou.club 图床 200，但客户端二次取图取不到 →
// 表现为「主页封面获取不到」。这里在脚本侧把图片取回转 base64 data URI 内联进响应，
// 客户端直接渲染、不再二次请求。定位参考：图图短剧.js v1.0.2 同一方案已验证。
const COVER_INLINE = String(process.env.MADOU_COVER_INLINE || "") !== "0";
const COVER_MAX_BYTES = Math.max(32 * 1024, Number(process.env.MADOU_COVER_MAX || 600 * 1024) || 600 * 1024);
const COVER_CONC = Math.max(1, Math.min(8, Number(process.env.MADOU_COVER_CONC || 4) || 4));
const coverInlineCache = new Map();
const coverInlineStat = { inline: 0, fallback: 0, bytes: 0 };

function sniffImageType(buf) {
  if (!buf || buf.length < 12) return "";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf.slice(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (buf.slice(0, 4).toString() === "GIF8") return "image/gif";
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "image/webp";
  return "";
}

/** 取图片二进制（沿用 nativeHttpGet 的 agent/重定向，但保留原始字节不 toString） */
function fetchCoverBinary(url, redirectLeft = 3) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (_) { return resolve(null); }
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search,
      method: "GET",
      headers: buildHeaders({ "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8", "Accept-Encoding": "identity" }),
      timeout: 12000,
      rejectUnauthorized: false,
      agent: u.protocol === "https:" ? HTTPS_AGENT : HTTP_AGENT,
    }, (res) => {
      const status = res.statusCode || 0;
      const loc = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && loc && redirectLeft > 0) {
        res.resume();
        const next = absUrl(loc, u.href);
        if (next) return fetchCoverBinary(next, redirectLeft - 1).then(resolve);
      }
      const chunks = [];
      let bytes = 0;
      res.on("data", (c) => { bytes += c.length; if (bytes <= COVER_MAX_BYTES + 1024) chunks.push(c); });
      res.on("end", () => resolve(status === 200 ? Buffer.concat(chunks) : null));
    });
    req.on("timeout", () => { req.destroy(); resolve(null); });
    req.on("error", () => resolve(null));
    req.end();
  });
}

/**
 * 内联单张封面（1.2.5：列表也用详情页同款原图，解决主页封面糊）：
 *  - 传入 URL 若是 -WxH 缩略图（列表卡片），先 upgradeCover 取原图 URL（1500x843 高清）尝试内联；
 *  - 原图取不到/超限 → 退回内联缩略图（仍能显示，只是糊）；再失败 → 原图直链。
 *  - detail 传入已是原图 URL，直接内联原图。
 * 任何失败都退回原图直链，行为不劣于旧版。
 */
async function resolveCoverInline(url) {
  const u = String(url || "").trim();
  if (!u) return "";
  if (u.startsWith("data:")) return u;
  const original = upgradeCover(u); // 去 -WxH 取原图（详情页同款）
  const fallback = original;        // 最终兜底：原图直链
  if (!COVER_INLINE) return fallback;
  if (coverInlineCache.has(u)) return coverInlineCache.get(u);
  // 依次尝试的 URL：原图优先（高清），其次原输入（缩略图）
  const candidates = [];
  if (original) candidates.push(original);
  if (u !== original) candidates.push(u);
  let out = fallback;
  for (const candidate of candidates) {
    try {
      const buf = await fetchCoverBinary(candidate);
      const mime = buf && sniffImageType(buf);
      if (mime && buf.length <= COVER_MAX_BYTES) {
        out = `data:${mime};base64,${buf.toString("base64")}`;
        coverInlineStat.inline++;
        coverInlineStat.bytes += buf.length;
        break;
      }
    } catch (_) {}
  }
  if (out === fallback) coverInlineStat.fallback++;
  if (coverInlineCache.size > 200) coverInlineCache.clear();
  coverInlineCache.set(u, out);
  return out;
}

/** 收尾汇总一行内联统计（避免逐张刷屏） */
function coverStatLine() {
  if (!COVER_INLINE || (!coverInlineStat.inline && !coverInlineStat.fallback)) return "";
  return ` 封面内联${coverInlineStat.inline}张(${(coverInlineStat.bytes / 1024 / 1024).toFixed(1)}MB)/退回${coverInlineStat.fallback}`;
}
function coverStatReset() { coverInlineStat.inline = 0; coverInlineStat.fallback = 0; coverInlineStat.bytes = 0; }

/** 批量内联列表封面，并发 COVER_CONC */
async function upgradeCoverList(list) {
  if (!Array.isArray(list)) return list;
  let idx = 0;
  const workers = Array.from({ length: Math.min(COVER_CONC, list.length) }, async () => {
    while (idx < list.length) {
      const i = idx++;
      if (list[i] && list[i].vod_pic) list[i].vod_pic = await resolveCoverInline(list[i].vod_pic);
    }
  });
  await Promise.all(workers);
  return list;
}

function pickImage(card) {
  const cands = [];
  const re = /(?:data-src|data-original|data-lazy-src|src)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(card))) {
    const v = decodeHtml(m[1]);
    if (!v || /^data:image/i.test(v) || /showcase\/img\/thumb\.png|showcase\/img\/logo|loading\.gif|placeholder/i.test(v)) continue;
    const abs = absUrl(v);
    if (abs) cands.push(abs);
  }
  return cands[0] || "";
}
function parseCards(html, limit = 100) {
  const out = [];
  const seen = new Set();
  const re = /<article[^>]*\bclass=["'][^"']*excerpt[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < limit) {
    const card = m[1];
    let href = "";
    const linkM = card.match(/<a[^>]+class=["'][^"']*thumbnail[^"']*["'][^>]+href=["']([^"']+)["']/i)
      || card.match(/<h2[^>]*>\s*<a[^>]+href=["']([^"']+)["']/i)
      || card.match(/<a[^>]+href=["'](https?:\/\/[^"']+\.html)["']/i);
    if (linkM) href = decodeHtml(linkM[1]);
    if (!href) continue;
    href = absUrl(href);
    if (!href) continue;
    let title = "";
    const h2 = card.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    if (h2) title = cleanText(h2[1]);
    if (!title) {
      const at = card.match(/<img[^>]+alt=["']([^"']+)["']/i);
      if (at) title = decodeHtml(at[1]);
    }
    if (!title) continue;
    const id = videoIdFromUrl(href);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const footer = card.match(/<footer[^>]*>([\s\S]*?)<\/footer>/i);
    const footerText = footer ? cleanText(footer[1]) : "";
    const catM = footerText.match(/([^\s()]{2,20})\s*$/);
    const likeM = card.match(/class=["'][^"']*post-like[^"']*["'][\s\S]{0,200}?<span>([^<]*)<\/span>/i);
    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pickImage(card),
      vod_remarks: footerText.replace(/\s+/g, " ").slice(0, 40),
      vod_douban_score: likeM ? str(likeM[1]) : "",
      type_name: catM ? catM[1] : "麻豆社",
    });
  }
  return out;
}

function videoIdFromUrl(url) {
  try {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/+|\/+$/g, "");
    if (!p || /\/(category|tag|author|page)\//.test("/" + p + "/")) return "";
    if (/^(likes|week|month|page|category|tag)$/i.test(p)) return "";
    if (!/\.html?$/i.test(p)) return "";
    return Buffer.from(p, "utf8").toString("base64url");
  } catch (_) { return ""; }
}
function urlFromVideoId(id) {
  const s = str(id);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  try {
    const p = Buffer.from(s, "base64url").toString("utf8");
    if (p && /\.html?$/i.test(p)) return new URL("/" + p.replace(/^\/+/, ""), SITE).href;
  } catch (_) {}
  if (/\.html?$/i.test(s)) return new URL("/" + s.replace(/^\/+/, ""), SITE).href;
  return "";
}

/* ---------------- 分类 / 筛选 ---------------- */

/**
 * 官网菜单（2026-11-22 实测 madou.club）：顶级分类 + 「其他原创/企划」二级分组(28 子项)。
 * 硬编码而非首页动态解析：该站常有 451/跳转，动态抓取易失败。
 */
const CATEGORY_GROUPS = [
  {
    id: 'group:original', name: '其他原创/企划',
    subs: [
      ['HongKongDoll', 'hongkongdoll'], ['PsychopornTW', 'psychoporntw'],
      ['91制片厂', '91%E5%88%B6%E7%89%87%E5%8E%82'], ['果冻传媒', '%E6%9E%9C%E5%86%BB%E4%BC%A0%E5%AA%92'],
      ['蜜桃影像', '%E8%9C%9C%E6%A1%83%E5%BD%B1%E5%83%8F'], ['天美传媒', '%E5%A4%A9%E7%BE%8E%E4%BC%A0%E5%AA%92'],
      ['皇家华人', '%E7%9A%87%E5%AE%B6%E5%8D%8E%E4%BA%BA'], ['兔子先生', '%E5%85%94%E5%AD%90%E5%85%88%E7%94%9F'],
      ['星空无限传媒', '%E6%98%9F%E7%A9%BA%E6%97%A0%E9%99%90%E4%BC%A0%E5%AA%92'], ['爱豆', '%E7%88%B1%E8%B1%86'],
      ['麻豆导演系列', '%E9%BA%BB%E8%B1%86%E5%AF%BC%E6%BC%94%E7%B3%BB%E5%88%97'], ['大象传媒', '%E5%A4%A7%E8%B1%A1%E4%BC%A0%E5%AA%92'],
      ['猫爪影像', '%E7%8C%AB%E7%88%AA%E5%BD%B1%E5%83%8F'], ['精东影业', '%E7%B2%BE%E4%B8%9C%E5%BD%B1%E4%B8%9A'],
      ['杏吧', '%E6%9D%8F%E5%90%A7'], ['乐播传媒', '%E4%B9%90%E6%92%AD%E4%BC%A0%E5%AA%92'],
      ['草莓', '%E8%8D%89%E8%8E%93'], ['抖阴', '%E6%8A%96%E9%98%B4'],
      ['SA国际传媒', 'sa%E5%9B%BD%E9%99%85%E4%BC%A0%E5%AA%92'], ['起点传媒/性视界传媒', '%E8%B5%B7%E7%82%B9%E4%BC%A0%E5%AA%92-%E6%80%A7%E8%A7%86%E7%95%8C%E4%BC%A0%E5%AA%92'],
      ['大鸟十八', '%E5%A4%A7%E9%B8%9F%E5%8D%81%E5%85%AB'], ['小鹏奇啪行', '%E5%B0%8F%E9%B9%8F%E5%A5%87%E5%93%AA%E8%A1%8C'],
      ['女优淫娃培训营', '%E5%A5%B3%E4%BC%98%E6%B7%AB%E5%A8%A5%E5%9F%B9%E8%AE%AD%E8%90%A5'], ['淫欲游戏王', '%E6%B7%AB%E6%AC%B2%E6%B8%B8%E6%88%8F%E7%8E%8B'],
      ['女神羞羞研究所', '%E5%A5%B3%E7%A5%9E%E7%BE%9E%E7%BE%9E%E7%A0%94%E7%A9%B6%E6%89%80'], ['突袭女优家', '%E7%AA%81%E8%A5%B2%E5%A5%B3%E4%BC%98%E5%AE%B6'],
      ['情趣K歌房', '%E6%83%85%E8%B6%A3K%E6%AD%8C%E6%88%BF'], ['KISS糖果屋', 'kiss%E7%B3%96%E6%9E%9C%E5%B1%8B'],
    ],
  },
];
const TOP_CATEGORIES = [
  { type_id: 'likes', type_name: '点赞排行' },
  { type_id: 'week', type_name: '7天热门' },
  { type_id: 'month', type_name: '30天热门' },
  { type_id: '/category/%E9%BA%BB%E8%B1%86%E4%BC%A0%E5%AA%92', type_name: '麻豆传媒' },
  { type_id: '/category/%E9%BA%BB%E8%B1%86%E7%95%AA%E5%A4%96%E7%AF%87', type_name: '麻豆番外篇' },
  { type_id: '/category/%E9%BA%BB%E8%B1%86%E8%8A%B1%E7%B5%AE', type_name: '麻豆花絮' },
  ...CATEGORY_GROUPS.map((g) => ({ type_id: g.id, type_name: g.name })),
];
function buildClassFilters() {
  const filters = {};
  for (const g of CATEGORY_GROUPS) {
    filters[g.id] = [{
      key: 'sub', name: '子分类', init: '',
      value: [{ name: '全部', value: '' }, ...g.subs.map(([name, slug]) => ({ name, value: `/category/${slug}` }))],
    }];
  }
  return filters;
}
function pickSubCategory(body) {
  const b = body || {};
  for (const key of ['filters', 'extend', 'ext', 'filter']) {
    let v = b[key];
    if (!v) continue;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    if (!v || typeof v !== 'object') continue;
    const sub = v.sub ?? v['子分类'];
    const val = String(Array.isArray(sub) ? (sub[0] || '') : (sub || '')).trim();
    if (val) return val;
  }
  return '';
}

function parseNavCategories(html) {
  const out = [];
  const seen = new Set();
  const nav = html.match(/<div[^>]*class=["'][^"']*sitenav[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const seg = nav ? nav[1] : html;
  const re = /<li[^>]*class=["'][^"']*menu-item-object-category[^"']*["'][^>]*>\s*<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(seg))) {
    const href = absUrl(decodeHtml(m[1]));
    const name = cleanText(m[2]);
    if (!href || !name || seen.has(href)) continue;
    seen.add(href);
    out.push({ type_id: href, type_name: name });
  }
  return out;
}
function parsePageCount(html, page = 1) {
  let max = page;
  const re = /href=["']([^"']*\/page\/(\d+)[^"']*)["']/gi;
  let m;
  while ((m = re.exec(html))) max = Math.max(max, toInt(m[2], page));
  return Math.max(1, max);
}
function buildCategoryPageUrl(typeId, page) {
  let base = str(typeId);
  if (!base) base = "likes";
  if (/^https?:\/\//i.test(base)) base = new URL(base).href.replace(/\/+$/, "");
  else base = new URL("/" + base.replace(/^\/+/, "").replace(/\/+$/, ""), SITE).href;
  if (page > 1) {
    if (/\/page\/\d+/.test(base)) base = base.replace(/\/page\/\d+/, `/page/${page}`);
    else base = base.replace(/\/+$/, "") + `/page/${page}`;
  }
  return base;
}

/* ---------------- 播放 ---------------- */

function parseSharePage(html) {
  const tokenM = html.match(/var\s+token\s*=\s*["']([^"']+)["']/i);
  const m3u8M = html.match(/var\s+m3u8\s*=\s*['"]([^'"]+)['"]/i);
  if (!m3u8M) return null;
  return {
    token: tokenM ? tokenM[1] : "",
    m3u8Path: m3u8M[1].replace(/\\\//g, "/").replace(/\/{2,}/g, "/"),
  };
}
function buildMediaUrl(m3u8Path, token) {
  let u = absUrl(m3u8Path, DASH);
  if (!u) return "";
  if (!token) return u;
  // 先删掉页面里可能已内嵌的旧 token，再设新 token：
  // 否则会拼出 ?token=旧&token=新，服务端取第一个 → 403（与过期现象完全一样，极难排查）
  try {
    const parsed = new URL(u);
    parsed.searchParams.delete("token");
    parsed.searchParams.set("token", token);
    return parsed.href;
  } catch (_) {
    return u + (u.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(token);
  }
}
async function resolvePlayUrl(shareUrl, opts) {
  const force = !!(opts && opts.force);
  const key = `madou:share:${sha1(shareUrl)}`;
  const cached = await cacheGet(key);
  // 命中判断必须留安全余量：裸比 expireAt 会在"只剩几秒"时把 URL 交出去，
  // 用户从点播到真正起播经常超时 → ExoPlayer 收到 403
  if (!force && cached && cached.url && cached.expireAt &&
      Date.now() < cached.expireAt - TOKEN_SAFETY_SEC * 1000) return cached;
  const res = await httpGet(shareUrl, { timeout: TIMEOUT });
  if (res.statusCode !== 200 || !res.body) {
    throw new Error(`share 页 HTTP ${res.statusCode} ${res.error || ""}`);
  }
  const share = parseSharePage(res.body);
  if (!share) throw new Error("share 页未找到 m3u8 变量");
  const url = buildMediaUrl(share.m3u8Path, share.token);
  if (!url) throw new Error("share 页 m3u8 地址为空");
  // 安全 TTL：min(上限, token 真实剩余 - 安全余量)；token 不是 JWT 时退回 TOKEN_TTL
  const remain = tokenRemainSec(share.token);
  const ttl = remain == null
    ? TOKEN_TTL
    : Math.max(0, Math.min(TOKEN_TTL, Math.floor(remain - TOKEN_SAFETY_SEC)));
  const rec = { url, token: share.token, expireAt: Date.now() + ttl * 1000, remain };
  memCache.set(key, { value: rec, expire: Date.now() + Math.max(1, ttl) * 1000 });
  if (remain != null) logI(`[play] token 剩余 ${Math.round(remain)}s → 缓存 TTL ${ttl}s`);
  return rec;
}

/* ---------------- 五个 handler ---------------- */

async function home(params, context) {
  try {
    logI(`[home] from=${context?.from || "web"} 入口`);
    coverStatReset();
    const html = await getHtml(SITE + "/", CACHE_TTL);
    const list = await upgradeCoverList(parseCards(html, 24));
    // 官网同款二级菜单（硬编码，避免 451/跳转导致动态解析失败）
    const classList = [...TOP_CATEGORIES];
    const filters = buildClassFilters();
    logI(`[home] list=${list.length} classes=${classList.length} filters=${Object.keys(filters).length}${coverStatLine()}`);
    return { class: classList, list, filters };
  } catch (err) {
    logE(`[home] 失败: ${err.message || err}`);
    return { class: TOP_CATEGORIES, list: [], filters: buildClassFilters() };
  }
}

async function category(params, context) {
  const body = objectOf(params);
  const page = Math.max(1, toInt(body.page ?? body.pg, 1));
  let typeId = str(body.categoryId ?? body.type_id ?? body.id ?? "likes");
  const sub = pickSubCategory(body);
  if (sub) typeId = sub;
  else if (/^group:/i.test(typeId)) {
    const g = CATEGORY_GROUPS.find((x) => x.id === typeId);
    typeId = (g && g.subs[0]) ? `/category/${g.subs[0][1]}` : 'likes';
  }
  try {
    const url = buildCategoryPageUrl(typeId, page);
    logI(`[category] typeId=${typeId} page=${page} url=${url}`);
    coverStatReset();
    const html = await getHtml(url, CACHE_TTL);
    const list = await upgradeCoverList(parseCards(html, 100));
    const pagecount = parsePageCount(html, page);
    logI(`[category] list=${list.length} pagecount=${pagecount}${coverStatLine()}`);
    return { page, pagecount, total: list.length ? (page - 1) * 20 + list.length : 0, limit: 20, list };
  } catch (err) {
    logE(`[category] 失败 typeId=${typeId}: ${err.message || err}`);
    return { page, pagecount: 0, total: 0, limit: 20, list: [] };
  }
}

async function detail(params, context) {
  const body = objectOf(params);
  const rawId = str(body.videoId ?? body.id ?? body.ids ?? "");
  const url = urlFromVideoId(rawId);
  if (!url) { logE(`[detail] videoId 非法: ${rawId.slice(0, 100)}`); return { list: [] }; }
  try {
    const html = await getHtml(url, CACHE_TTL);
    const title = (html.match(/<h1[^>]*class=["'][^"']*article-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i)
      || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i));
    const name = title ? cleanText(title[1]) : "麻豆社视频";
    const iframe = html.match(/<iframe[^>]+src=["']?([^"'\s>]+)["']?/i);
    const shareUrl = iframe ? absUrl(decodeHtml(iframe[1])) : "";
    const shareId = (shareUrl.match(/\/share\/([A-Za-z0-9]+)/) || [])[1] || "";
    const poster = shareId ? `${DASH}/videos/${shareId}/poster.jpg` : "";
    const ogPic = str((html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || [])[1] || "");
    // 【重要】该站没有 og:image（恒为空），真实封面在页面尾部 window.TBUI.shareimage，
    // 且它本身就是原图（不带 -WxH 后缀）。
    const shareImg = str((html.match(/shareimage\s*:\s*['"]([^'"]+)['"]/i) || [])[1] || "");
    const coverPic = str((html.match(/<img[^>]+(?:data-src|src)=["']([^"']*\/covers\/[^"']+)["']/i) || [])[1] || "");
    // 【重要】详情页正文 0 张 img，coverPic 正则实际取到的是"相关推荐"区第一张图
    // → 每篇文章封面都会显示成同一张错图。所以 coverPic 必须放最后兜底。
    // 优先级：og:image > TBUI.shareimage(本片真实封面) > dash poster(每片唯一) > 页面首张 covers(兜底)
    const picRaw = (ogPic ? upgradeCover(absUrl(ogPic)) : "")
      || (shareImg ? upgradeCover(absUrl(shareImg)) : "")
      || (poster || "")
      || (coverPic ? upgradeCover(absUrl(coverPic)) : "");
    // 详情封面同样在脚本侧内联，避免客户端二次取 madou.club 图床失败（主页同款问题）。
    const pic = await resolveCoverInline(picRaw);
    const catM = html.match(/<span[^>]*class=["'][^"']*item-3[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([^<]+)<\/a>/i);
    const tags = [...html.matchAll(/<a[^>]+href=["'][^"']*\/tag\/[^"']+["'][^>]*>([^<]+)<\/a>/gi)].map((m) => cleanText(m[1])).filter(Boolean);
    const descM = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
    const description = descM ? decodeHtml(descM[1]) : "";

    if (!shareUrl) {
      logE(`[detail] 未找到 iframe share 地址 url=${url}`);
      return { list: [] };
    }
    const playId = `${shareUrl}|||${Buffer.from(JSON.stringify({ n: name, u: url }), "utf8").toString("base64url")}`;
    const vod = {
      vod_id: rawId,
      vod_name: name,
      vod_pic: pic,
      vod_remarks: tags.slice(0, 3).join(" / "),
      vod_content: description,
      type_name: catM ? cleanText(catM[1]) : "麻豆社",
      vod_area: "国产",
      vod_lang: "国语",
      vod_play_sources: [{ name: "麻豆社", episodes: [{ name: "正片", playId }] }],
      vod_play_from: "麻豆社",
      vod_play_url: `正片$${playId}`,
    };
    logI(`[detail] name=${name} share=${shareUrl.slice(0, 70)}`);
    return { list: [vod] };
  } catch (err) {
    logE(`[detail] 失败 videoId=${rawId.slice(0, 80)}: ${err.message || err}`);
    return { list: [] };
  }
}

async function search(params, context) {
  const body = objectOf(params);
  const keyword = str(body.keyword ?? body.wd ?? body.key ?? "");
  const page = Math.max(1, toInt(body.page ?? body.pg, 1));
  if (!keyword) return { page: 1, pagecount: 0, total: 0, limit: 20, list: [] };
  try {
    const base = new URL("/", SITE);
    base.searchParams.set("s", keyword);
    let url = base.href;
    if (page > 1) url = new URL(`/page/${page}?s=${encodeURIComponent(keyword)}`, SITE).href;
    logI(`[search] keyword=${keyword} page=${page} url=${url}`);
    coverStatReset();
    const html = await getHtml(url, CACHE_TTL);
    const list = await upgradeCoverList(parseCards(html, 100));
    const pagecount = parsePageCount(html, page);
    logI(`[search] keyword=${keyword} list=${list.length} pagecount=${pagecount}${coverStatLine()}`);
    return { page, pagecount, total: list.length ? (page - 1) * 20 + list.length : 0, limit: 20, list };
  } catch (err) {
    logE(`[search] 失败 keyword=${keyword}: ${err.message || err}`);
    return { page, pagecount: 0, total: 0, limit: 20, list: [] };
  }
}

async function play(params, context) {
  const body = objectOf(params);
  const raw = str(body.playId ?? body.id ?? body.url ?? "");
  const flag = str(body.flag ?? "麻豆社") || "麻豆社";
  try {
    if (!raw) throw new Error("playId 缺失");
    logI(`[play] 入口 playId=${raw.slice(0, 120)} flag=${flag}`);
    const shareUrl = absUrl(raw.split("|||")[0]);
    if (!shareUrl) throw new Error("share 地址为空");
    // 【2026-12】每次 play 都重新解析 share 页拿最新 token：
    // 旧逻辑缓存 70s，用户从详情页点播到真正起播常超过 70s，
    // 返回过期 token 会让 ExoPlayer 收到 403（IO_BAD_HTTP_STATUS）。
    let resolved = null;
    try {
      resolved = await resolvePlayUrl(shareUrl, { force: true });
    } catch (e1) {
      logWarnIfAny(`[play] 强制刷新 token 失败，尝试缓存: ${e1.message || e1}`);
      resolved = await resolvePlayUrl(shareUrl);
    }
    logI(`[play] m3u8=${resolved.url.slice(0, 140)}`);
    // 轻量探针：只读前 2KB 看状态码。ExoPlayer 的 IO_BAD_HTTP_STATUS 不区分
    // 403(token/防盗链) / 451(地区) / 404(路径变更)，这里把真实码落日志便于定位。
    // 注意：只探入口清单，不对分片做 Range 预检（会把好链路打成 403）。
    try {
      const probe = await nativeHttpGet(resolved.url, { timeout: 6000, maxBytes: 2048 });
      const head = String(probe.body || "").slice(0, 120);
      const isM3u8 = /^#EXTM3U/.test(head);
      logI(`[play] m3u8 探针 status=${probe.statusCode} isM3u8=${isM3u8} bytes=${probe.bytes || 0}`);
      if (probe.statusCode !== 200) {
        logE(`[play] m3u8 被拒 status=${probe.statusCode}（403=token/防盗链 451=地区封锁 404=路径变更）`);
      } else if (!isM3u8) {
        logE(`[play] 返回的不是 m3u8（可能被 302 到验证页）first=${head.split("\n")[0]}`);
      }
    } catch (pe) {
      logI(`[play] m3u8 探针跳过: ${pe.message || pe}`);
    }
    return {
      urls: [{ name: flag, url: resolved.url }],
      url: resolved.url,
      flag,
      // 【2026-12】去掉 Origin：Origin 是浏览器 CORS 概念，原生播放器（ExoPlayer/IJK）
      // 带上它反而可能被 CDN 判为异常来源返回 403 → ERROR_CODE_IO_BAD_HTTP_STATUS。
      // 只保留 UA + Referer（站点/CDN 常规校验项）。
      header: {
        "User-Agent": UA,
        "Referer": SITE + "/",
      },
      parse: 0,
    };
  } catch (err) {
    logE(`[play] 失败: ${err.message || err}`);
    return { urls: [], flag, header: {}, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
