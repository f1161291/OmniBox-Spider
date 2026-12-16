// @name 西瓜短剧
// @author 梦
// @description 西瓜短剧 xgshort.com（Vue SPA + Express API，全站免费无金币）：首页模块/分类/搜索/详情选集/播放；v2.0.0 改为自动注册游客账号换取 Bearer token（不再内置会过期的写死 token），并新增 公共 Reader / FlareSolverr / 代理 多通道绕 Cloudflare。
// @version 2.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/%E5%BD%B1%E8%A7%86/%E9%87%87%E9%9B%86/%E8%A5%BF%E7%93%9C%E7%9F%AD%E5%89%A7.js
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
 *   XGSHORT_TOKEN            Bearer JWT（可选；不填则自动注册游客账号）
 *   XGSHORT_COOKIE           cf_clearance 等 cookie 串（可选，自动游客流程会自己攒）
 *   XGSHORT_READER           公共 Reader 通道开关，默认 1（=0 关闭）
 *   XGSHORT_READER_BASE      Reader 前缀，默认 https://r.jina.ai/（填了就只用它）
 *   XGSHORT_READER_PROXIES   多个 Reader 后端，逗号分隔（含 ?quest= / ?url= 的按 query 拼）
 *   XGSHORT_ORIGIN           源站直连：填 https://<源站IP或自有反代>，请求改投它但 Host/SNI 仍是站点域名
 *   XGSHORT_READER_KEY       Reader 的 Bearer key（可选，也可用 JINA_API_KEY）
 *   XGSHORT_AUTH_TTL         游客凭证缓存秒数，默认 604800（7 天）
 *   XGSHORT_PROXY            代理，支持 http://host:port 或 socks5://host:port（强烈建议配置）
 *   XGSHORT_CHANNEL          首页频道 id，默认 1
 *   XGSHORT_SIZE             选集单页条数，默认 5000
 *   XGSHORT_UA               自定义 UA（配合 cf_clearance 时必须与浏览器一致）
 *   XGSHORT_FLARESOLVERR_URL 可选 FlareSolverr 地址（代理不可用时的兜底）
 * 【stdout 纪律】宿主通过 stdout 读 handler 返回的 JSON，脚本绝不向 stdout 写日志。
 *
 * 【v2.0.0 变更（2026-12-16）】
 *   1) 不再内置写死的 Bearer token / cf_clearance（旧内置 token exp=1797242366 已过期，
 *      表现是一直 401「登录信息无效或已过期」）。改为在需要鉴权时**自动注册游客账号**：
 *      站点前端打开时也会做同样的事（用户反馈：打开网站会自动注册游客帐户），
 *      脚本按候选端点表逐个 POST（/api/account/guest、/api/user/guest、/api/auth/guest …），
 *      从响应 JSON（token/accessToken/access_token/jwt/authorization）或 set-cookie 取凭证，
 *      成功后写 OmniBox 缓存（key=xgshort:auth，7 天），401 时自动重取一次。
 *   2) 新增公共 Reader 通道（r.jina.ai，默认开，XGSHORT_READER=0 关），与
 *      FlareSolverr / XGSHORT_PROXY 组成四通道，绕 Cloudflare 按 IP/地区拦截。
 *   3) home 下发 filters（map[分类ID] => [排序]），符合宿主 models.SpiderFilter 结构。
 *   4) 想用自己浏览器的登录态：XGSHORT_TOKEN=<JWT>、XGSHORT_COOKIE="cf_clearance=...; __cf_bm=..."。
 */

/* ------------------------------------------------------------------ *
 * stdout 消毒：宿主用 stdout 读 handler 返回的 JSON 对象。
 * 但部分宿主版本的 omnibox_sdk.log 会把日志以 JSON.stringify 字符串写进
 * 同一个 stdout，Go 侧先读到字符串就报：
 *   json: cannot unmarshal string into Go value of type
 *   models.SpiderHomeResponse / models.SpiderCategoryResponse
 * 规则：完整 JSON 且为 string/number/boolean/null、或纯文本行 -> 改走 stderr；
 *       完整 JSON 且为 object/array -> 放行（runner 的响应）。
 * ------------------------------------------------------------------ */
/* 必须在 require("omnibox_sdk") 之前安装：若 SDK 在 require 时就把
 * process.stdout.write 绑定成常量，装晚了守卫永远拦不到它。 */
(function installStdoutGuard() {
  try {
    if (!process || !process.stdout || process.stdout.__xgsGuard) return;
    process.stdout.__xgsGuard = true;
    /* 第二道闸：SDK 可能用 fs.writeSync(1, ...) 直接写 fd 1，绕过 stdout.write。
     * 把 fs.writeSync/write 对 fd 1 的写入重定向到 fd 2（stderr）。 */
    try {
      const fs = require("fs");
      if (!fs.__xgsFdGuard) {
        fs.__xgsFdGuard = true;
        const origWriteSync = fs.writeSync.bind(fs);
        const origWrite = fs.write.bind(fs);
        fs.writeSync = function (fd, ...rest) {
          if (fd === 1) fd = 2;
          return origWriteSync(fd, ...rest);
        };
        fs.write = function (fd, ...rest) {
          if (fd === 1) fd = 2;
          return origWrite(fd, ...rest);
        };
      }
    } catch (_) {}
    const origOut = process.stdout.write.bind(process.stdout);
    const origErr = process.stderr.write.bind(process.stderr);
    const state = { inJson: false, pending: "" };
    const toErr = (chunk, encoding, cb) => {
      try { return origErr(chunk, encoding, cb); } catch (_) { return true; }
    };
    const parseOk = (t) => { try { JSON.parse(t); return true; } catch (_) { return false; } };
    const looksJson = (t) => /^\s*\{/.test(t) || /^\s*\[\s*(?:\{|-?\d|"|true|false|null|\])/.test(t);
    // JSON 标量行（"..." / 123 / true / null）：SDK 把日志 JSON.stringify 成字符串时就是这种，
    // 一定不是响应对象，直接转 stderr。
    const looksScalar = (t) => /^\s*"/.test(t) || /^\s*(?:-?\d+(?:\.\d+)?|true|false|null)\s*$/.test(t);
    // 识别 SDK 日志信封：{level,message,...} / {time,level,msg} 之类，一律不算响应
    const LOG_KEYS = new Set(["level", "message", "msg", "time", "timestamp", "ts", "logger", "caller", "error", "stack"]);
    const isLogEnvelope = (v) => {
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const keys = Object.keys(v);
      if (!keys.length) return false;
      if (!keys.every((k) => LOG_KEYS.has(k))) return false;
      return keys.includes("level") || keys.includes("message") || keys.includes("msg");
    };
    /* 关键：不完整的 JSON 分片【绝不能】先写 stdout 再等后续。
     * 之前那版一遇到 parse 失败就 state.inJson=true 并立刻 origOut(chunk)，
     * 于是「多行日志拼在同一个 chunk」这种情况被原样写进 stdout，宿主读到的
     * 第一段就成了字符串 → json: cannot unmarshal string。
     * 现在改成：先缓冲到 pending，只有整段能 JSON.parse 且不是日志信封才放行到
     * stdout；超过 MAX_PENDING 或明显不是 JSON 的一律转 stderr。 */
    const MAX_PENDING = 4 * 1024 * 1024;
    const flushPending = () => {
      if (!state.pending) return;
      const text = state.pending;
      state.pending = "";
      if (parseOk(text)) {
        let v;
        try { v = JSON.parse(text); } catch (_) { v = undefined; }
        if (v !== null && typeof v === "object" && !isLogEnvelope(v)) {
          origOut(text);
          return;
        }
      }
      toErr(text);
    };
    process.stdout.write = function (chunk, encoding, cb) {
      const text = String(chunk == null ? "" : chunk);
      // 已经在攒分片：继续攒，攒到能解析再决定去处
      if (state.inJson) {
        state.pending += text;
        if (parseOk(state.pending)) {
          state.inJson = false;
          flushPending();
        } else if (state.pending.length > MAX_PENDING) {
          state.inJson = false;
          flushPending();
        }
        return true;
      }
      if (looksScalar(text)) return toErr(chunk, encoding, cb);
      if (looksJson(text)) {
        if (parseOk(text)) {
          let v;
          try { v = JSON.parse(text); } catch (_) { v = undefined; }
          if (v !== null && typeof v === "object" && !isLogEnvelope(v)) return origOut(chunk, encoding, cb);
          return toErr(chunk, encoding, cb);
        }
        // 可能是 JSON 分片，也可能是多行日志：先攒着，不要急着写 stdout
        state.inJson = true;
        state.pending = text;
        return true;
      }
      return toErr(chunk, encoding, cb);
    };
    // 进程退出前把没落地的缓冲决定掉，避免响应被吞
    process.on("exit", () => {
      if (state.inJson && state.pending) {
        state.inJson = false;
        flushPending();
      }
    });
  } catch (_) {}
})();

const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");
const http = require("http");
const https = require("https");
const net = require("net");
const tls = require("tls");
const zlib = require("zlib");
let axios = null;
try { axios = require("axios"); } catch (_) { axios = null; }

const PREFIX = "[西瓜短剧]";
const HOST = String(process.env.XGSHORT_HOST || "https://www.xgshort.com").replace(/\/+$/, "");
const HOST_LIST = Array.from(new Set([HOST, "https://www.xgshort.com", "https://m.xgshort.com"].filter(Boolean)));

/* 鉴权状态：token/cookie 运行时可变（游客账号自动注册 + 401 续期）。
 * 不再内置写死 token —— 旧的 exp=1797242366 已过期，只会让所有接口 401。 */
const AUTH = {
  token: String(process.env.XGSHORT_TOKEN || "").trim(),
  cookie: String(process.env.XGSHORT_COOKIE || "").trim(),
  source: process.env.XGSHORT_TOKEN ? "env" : "",
};
const AUTH_CACHE_KEY = "xgshort:auth";
const AUTH_CACHE_TTL = Math.max(3600, parseInt(process.env.XGSHORT_AUTH_TTL || "604800", 10) || 604800);
/* 游客注册候选端点（站点前端打开时自己会打其中一个；顺序即优先级） */
const GUEST_PATHS = [
  "/api/account/guest",
  "/api/user/guest",
  "/api/auth/guest",
  "/api/guest/login",
  "/api/account/anonymous",
  "/api/user/anonymous",
  "/account/guest",
  "/api/v1/auth/guest",
  "/app/v1/auth/guest",
];
const READER_ON = String(process.env.XGSHORT_READER || "1") !== "0";
const READER_KEY = String(process.env.XGSHORT_READER_KEY || process.env.JINA_API_KEY || "").trim();
// 多个 Reader 后端：prefix 拼在路径前（jina 风格），query 拼 encodeURIComponent 到 = 后
const READER_TARGETS = (() => {
  const out = [];
  const isQuery = (u) => /[?&](quest|url|target|u)=$/.test(u);
  const base = String(process.env.XGSHORT_READER_BASE || "").trim();
  if (base) out.push({ url: base, mode: isQuery(base) ? "query" : "prefix" });
  else {
    out.push({ url: "https://r.jina.ai/", mode: "prefix" });
    out.push({ url: "https://api.codetabs.com/v1/proxy?quest=", mode: "query" });
    out.push({ url: "https://api.allorigins.win/raw?url=", mode: "query" });
  }
  for (const u of String(process.env.XGSHORT_READER_PROXIES || "").split(",").map((x) => x.trim()).filter(Boolean)) {
    out.push({ url: u, mode: isQuery(u) ? "query" : "prefix" });
  }
  return out;
})();
// 源站直连：站点域名被 Cloudflare 按 IP/地区硬封时，把请求改投到源站/自有反代，Host 与 SNI 仍是站点域名
const ORIGIN = String(process.env.XGSHORT_ORIGIN || "").trim().replace(/\/+$/, "");
const PROXY = String(process.env.XGSHORT_PROXY || "").trim();
const CHANNEL = String(process.env.XGSHORT_CHANNEL || "1").trim();
const PAGE_DEFAULT = Math.max(1, parseInt(process.env.XGSHORT_PAGE_SIZE || "20", 10) || 20);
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


/* ---------------- 基础工具 ---------------- */

/** 版本自报：宿主日志里一眼确认加载的是哪版脚本 */
const SCRIPT_VERSION = "2.1.0";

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

/**
 * 解析代理串。
 * 【重要】Clash/V2Ray 的 mixed 端口（7893/8096 等）是 **HTTP 代理**，即便写成 https:// 也不能当真 TLS 代理用，
 * 否则 OpenSSL 报 `wrong version number`（向明文端口发 ClientHello）。所以除 socks5/socks4 外一律按 http 代理。
 */
function parseProxy(raw) {
  const s = text(raw);
  if (!s) return null;
  try {
    const u = new URL(/^[a-z0-9+.-]+:\/\//i.test(s) ? s : `http://${s}`);
    const scheme = u.protocol.replace(":", "").toLowerCase();
    const isSocks = scheme === "socks5" || scheme === "socks5h" || scheme === "socks4";
    return {
      // 非 socks 一律走 http 代理，避免明文端口被当成 TLS
      protocol: isSocks ? scheme : "http",
      host: u.hostname,
      port: Number(u.port) || (isSocks ? 1080 : 7890),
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
  if (AUTH.token) h.Authorization = /^Bearer\s/i.test(AUTH.token) ? AUTH.token : `Bearer ${AUTH.token}`;
  if (AUTH.cookie) h.Cookie = AUTH.cookie;
  return Object.assign(h, extra || {});
}

/* ---------------- 请求层 ---------------- */

/**
 * 手工 CONNECT 隧道（最可靠的 HTTPS-over-HTTP-Proxy 方式）。
 * 不走 axios 的 proxy 配置——Clash/V2Ray mixed 端口用 axios.proxy 常报
 * `wrong version number`（把明文端口当 TLS）或 `socket disconnected before secure TLS`。
 */
function proxyTunnelGet(url, proxy) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const isHttps = u.protocol === "https:";
    const port = Number(u.port) || (isHttps ? 443 : 80);
    const host = u.hostname;
    const authHeader = proxy.auth
      ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.auth.username}:${proxy.auth.password}`).toString("base64")}\r\n`
      : "";
    const socket = net.connect({ host: proxy.host, port: proxy.port });
    socket.setTimeout(TIMEOUT);
    let settled = false;
    const fail = (e) => { if (settled) return; settled = true; try { socket.destroy(); } catch (_) {} reject(e); };
    const done = (v) => { if (settled) return; settled = true; resolve(v); };

    socket.on("timeout", () => fail(new Error(`代理连接超时 ${proxy.host}:${proxy.port}`)));
    socket.on("error", (e) => fail(new Error(`代理连接失败 ${proxy.host}:${proxy.port}: ${e.message}`)));
    socket.once("connect", () => {
      if (!isHttps) {
        // http 目标：直接明文请求
        const req = `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nConnection: close\r\n${authHeader}${Object.entries(buildHeaders()).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`;
        socket.write(req);
        return collectRaw(socket, done, fail);
      }
      socket.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n${authHeader}Connection: keep-alive\r\n\r\n`);
      let buf = Buffer.alloc(0);
      const onData = (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        const idx = buf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        const head = buf.slice(0, idx).toString("latin1");
        const status = parseInt((head.match(/^HTTP\/\d\.\d\s+(\d+)/) || [])[1] || "0", 10);
        if (status !== 200) {
          socket.removeListener("data", onData);
          return fail(new Error(`代理 CONNECT 失败 status=${status} ${head.split("\r\n")[0]}`));
        }
        socket.removeListener("data", onData);
        const rest = buf.slice(idx + 4);
        const tlsSock = tls.connect({ socket, servername: host, rejectUnauthorized: false, ...CHROME_TLS }, () => {
          const req = `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nConnection: close\r\nAccept-Encoding: gzip, deflate, br\r\n${Object.entries(buildHeaders()).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`;
          tlsSock.write(req);
          if (rest.length) collectRaw(tlsSock, done, fail, rest);
          else collectRaw(tlsSock, done, fail);
        });
        tlsSock.on("error", (e) => fail(new Error(`TLS 失败: ${e.message}`)));
        tlsSock.setTimeout(TIMEOUT, () => fail(new Error("TLS 请求超时")));
      };
      socket.on("data", onData);
    });
  });
}

/** 收集原始 HTTP 响应，解 chunked + gzip/deflate/br */
function collectRaw(sock, done, fail, initial) {
  const chunks = initial ? [initial] : [];
  sock.on("data", (c) => chunks.push(c));
  sock.on("end", () => {
    try {
      const raw = Buffer.concat(chunks);
      const idx = raw.indexOf("\r\n\r\n");
      if (idx < 0) return fail(new Error("响应无 header 结束符"));
      const head = raw.slice(0, idx).toString("latin1");
      const status = parseInt((head.match(/^HTTP\/\d\.\d\s+(\d+)/) || [])[1] || "0", 10);
      let body = raw.slice(idx + 4);
      const enc = ((head.match(/content-encoding:\s*([^\r\n]+)/i) || [])[1] || "").trim().toLowerCase();
      const isChunked = /transfer-encoding:\s*chunked/i.test(head);
      if (isChunked) body = dechunk(body);
      if (enc === "gzip") { try { body = zlib.gunzipSync(body); } catch (_) {} }
      else if (enc === "deflate") { try { body = zlib.inflateSync(body); } catch (_) { try { body = zlib.inflateRawSync(body); } catch (_) {} } }
      else if (enc === "br") { try { body = zlib.brotliDecompressSync(body); } catch (_) {} }
      done({ statusCode: status, body: body.toString("utf8") });
    } catch (e) { fail(e); }
  });
  sock.on("error", (e) => fail(e));
}

function dechunk(buf) {
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf("\r\n", pos);
    if (nl < 0) break;
    const size = parseInt(buf.slice(pos, nl).toString("latin1").trim(), 16);
    if (!size || Number.isNaN(size)) break;
    out.push(buf.slice(nl + 2, nl + 2 + size));
    pos = nl + 2 + size + 2;
  }
  return out.length ? Buffer.concat(out) : buf;
}

/** 直连（无代理）用原生 https/http，避免宿主 axios 环境差异 */
/**
 * 浏览器 TLS 指纹对齐（关键）。
 * Node 的 ClientHello（cipher 顺序、扩展集合、椭圆曲线偏好）与 Chrome 差异极大，
 * Cloudflare 对 API 端点做 JA3/JA4 指纹识别，Node 默认指纹直接被判成机器人，
 * 表现为「同一个出口 IP，浏览器 200、Node 403 WAF硬封」。
 * 这里把 tls.connect 的参数对齐到 Chrome 134 的典型集合。
 */
const CHROME_TLS = {
  // 与 Chrome 134 一致的 cipher 顺序（TLS1.3 在前，TLS1.2 ECDHE 组在后）
  ciphers: [
    "TLS_AES_128_GCM_SHA256",
    "TLS_AES_256_GCM_SHA384",
    "TLS_CHACHA20_POLY1305_SHA256",
    "ECDHE-ECDSA-AES128-GCM-SHA256",
    "ECDHE-RSA-AES128-GCM-SHA256",
    "ECDHE-ECDSA-AES256-GCM-SHA384",
    "ECDHE-RSA-AES256-GCM-SHA384",
    "ECDHE-ECDSA-CHACHA20-POLY1305",
    "ECDHE-RSA-CHACHA20-POLY1305",
    "ECDHE-RSA-AES128-SHA",
    "ECDHE-RSA-AES256-SHA",
    "AES128-GCM-SHA256",
    "AES256-GCM-SHA384",
    "AES128-SHA",
    "AES256-SHA",
  ].join(":"),
  // Chrome 支持的组顺序：X25519 优先，然后 P-256，最后 P-384
  ecdhCurve: "X25519:P-256:P-384",
  // TLS1.2 的签名算法顺序（Chrome 把 RSA-PSS 放最前）
  sigalgs: [
    "rsa_pss_rsae_sha256",
    "rsa_pss_rsae_sha384",
    "rsa_pss_rsae_sha512",
    "ecdsa_secp256r1_sha256",
    "rsa_pkcs1_sha256",
    "ecdsa_secp384r1_sha384",
    "rsa_pkcs1_sha384",
    "rsa_pkcs1_sha512",
  ].join(":"),
  minVersion: "TLSv1.2",
  maxVersion: "TLSv1.3",
  // 只协商 http/1.1：本脚本用原始文本发 HTTP/1.1 请求，
  // 若 ALPN 谈成 h2 会拿到 HTTP/2 帧而解析失败。JA3 指纹主要看
  // cipher/扩展/曲线，ALPN 影响很小，这里优先保证请求能跑通。
  ALPNProtocols: ["http/1.1"],
};

/** 若配了 XGSHORT_ORIGIN，把 *.xgshort.com 的请求改投到源站，Host/SNI 保持站点域名 */
function routeFor(u) {
  if (!ORIGIN) return null;
  const host = String(u.hostname || "").toLowerCase();
  if (!/(^|\.)xgshort\.com$/.test(host)) return null;
  let o;
  try { o = new URL(ORIGIN); } catch (_) { return null; }
  return {
    hostname: o.hostname,
    port: Number(o.port) || (o.protocol === "http:" ? 80 : 443),
    protocol: o.protocol,
    servername: host,
    hostHeader: u.host,
  };
}

function directGet(url) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const route = routeFor(u);
    const lib = route ? (route.protocol === "http:" ? http : https) : (u.protocol === "https:" ? https : http);
    const req = lib.request({
      hostname: route ? route.hostname : u.hostname,
      port: route ? route.port : (Number(u.port) || (u.protocol === "https:" ? 443 : 80)),
      path: `${u.pathname}${u.search}`,
      method: "GET",
      ...(u.protocol === "https:" ? CHROME_TLS : {}),
      ...(route && u.protocol === "https:" ? { servername: route.servername } : {}),
      headers: buildHeaders(route ? { Host: route.hostHeader } : undefined),
      timeout: TIMEOUT,
      rejectUnauthorized: false,
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ statusCode: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("timeout", () => { req.destroy(new Error("请求超时")); });
    req.on("error", reject);
    req.end();
  });
}

/** 统一网络出口：有代理走 CONNECT 隧道，否则直连 */
async function netGet(url) {
  if (PROXY_CONF) {
    if (PROXY_CONF.protocol === "socks5" || PROXY_CONF.protocol === "socks5h" || PROXY_CONF.protocol === "socks4") {
      try {
        const SocksProxyAgent = require("socks-proxy-agent");
        const agent = new SocksProxyAgent(`${PROXY_CONF.protocol}://${PROXY_CONF.host}:${PROXY_CONF.port}`);
        return await new Promise((resolve, reject) => {
          const u = new URL(url);
          const req = https.request({
            hostname: u.hostname, port: Number(u.port) || 443, path: `${u.pathname}${u.search}`,
            method: "GET", headers: buildHeaders(), agent, timeout: TIMEOUT, rejectUnauthorized: false,
          }, (res) => {
            const cs = [];
            res.on("data", (c) => cs.push(c));
            res.on("end", () => resolve({ statusCode: res.statusCode || 0, body: Buffer.concat(cs).toString("utf8") }));
          });
          req.on("timeout", () => req.destroy(new Error("超时")));
          req.on("error", reject);
          req.end();
        });
      } catch (_) { /* 缺 socks 依赖则退化为 http 隧道 */ }
    }
    return proxyTunnelGet(url, { ...PROXY_CONF, protocol: "http" });
  }
  return directGet(url);
}

async function axiosGet(url) {
  return netGet(url);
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

/** 打印出口 IP/colo，用于判断是否被 CF 按地区拦截（必须走同一条代理链路，否则看到的是宿主 IP） */
async function logTrace() {
  try {
    const pick = (body, k) => (String(body).match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1] || "";
    const ips = [];
    let last = null;
    // 连打两次：出口 IP 若变化，说明代理是轮换池，cf_clearance 永远绑定不上 -> 必然 403
    for (let i = 0; i < 2; i++) {
      const r = await netGet(`${HOST}/cdn-cgi/trace`);
      if (r.statusCode !== 200 || !r.body) break;
      const ip = pick(r.body, "ip");
      ips.push(ip);
      last = r.body;
    }
    if (!last) return;
    const stable = ips.length >= 2 && ips[0] === ips[1];
    await log("info", `[trace] ip=${pick(last, "ip")} loc=${pick(last, "loc")} colo=${pick(last, "colo")} warp=${pick(last, "warp")}`
      + (ips.length >= 2 ? ` 出口${stable ? "稳定" : `会变(${ips.join(" -> ")})，cf_clearance 绑 IP 必然失效`}` : ""));
  } catch (e) {
    await log("warn", `[trace] 获取失败: ${(e && e.message) || e}`);
  }
}

/** 统一 GET：配了代理只用代理链路（SDK 不走代理，混用只会刷 403 噪音） */
/* 串行闸门 + 最小间隔：宿主会并发调用 category(1/2/3/4)，
 * Cloudflare 对同 IP 突发请求直接返 403，必须排队错峰。 */
const REQ_MIN_GAP = Math.max(0, parseInt(process.env.XGSHORT_MIN_GAP || "700", 10) || 700);
const REQ_MAX_RETRY = Math.max(1, parseInt(process.env.XGSHORT_RETRY || "3", 10) || 3);
let reqChain = Promise.resolve();
let lastReqAt = 0;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** 全局串行：同一时刻只有一个请求在飞，且相邻请求至少间隔 REQ_MIN_GAP 毫秒 */
function withGate(fn) {
  const run = async () => {
    const wait = REQ_MIN_GAP - (Date.now() - lastReqAt);
    if (wait > 0) await sleep(wait);
    try { return await fn(); } finally { lastReqAt = Date.now(); }
  };
  const p = reqChain.then(run, run);
  reqChain = p.catch(() => {});
  return p;
}

/** 单次请求：按链路依次尝试，返回 {ok, body} 或抛错 */
/** 从 CF 403 页面里提取诊断线索：是「IP/地区被封」还是「challenge/clearance 过期」 */
function cfDiagnose(status, body) {
  const b = String(body || "");
  const bits = [];
  const ray = (b.match(/cf-ray[^0-9a-z]*([0-9a-f]{8,}-[A-Z]{3})/i) || [])[1];
  if (ray) bits.push(`ray=${ray}`);
  const errCode = (b.match(/error code:\s*(\d{3})/i) || [])[1];
  if (/Sorry, you have been blocked/i.test(b)) bits.push("判定=WAF硬封(IP/地区)");
  else if (/Just a moment|Enable JavaScript and cookies|cf_chl_|challenge-platform/i.test(b)) bits.push("判定=JS挑战(clearance过期或UA不匹配)");
  else if (errCode) bits.push(`判定=CF错误码 ${errCode}`);
  else bits.push("判定=未知");
  const title = (b.match(/<title[^>]*>([\s\S]{0,80}?)<\/title>/i) || [])[1];
  if (title) bits.push(`title=${title.trim().replace(/\s+/g, " ")}`);
  bits.push(`len=${b.length}`);
  return bits.join(" ");
}

async function tryOnce(url, label0) {
  let lastErr = null;
  let sawAuth = false;
  // 顺序：直连(或代理) → 公共 Reader → 宿主 SDK → FlareSolverr
  // CF 按 IP/机房硬封时，Reader 是唯一不需要用户自备代理的通道，故排第二
  const chain = [netGet];
  if (READER_ON) chain.push(readerGet);
  if (!PROXY_CONF) chain.push(sdkGet);
  chain.push(flareGet);
  for (const fn of chain) {
    const label = fn === netGet ? (PROXY_CONF ? "proxy" : "direct") : fn.name;
    try {
      const r = await fn(url);
      // 401 判定要排在「200 即成功」之前：Reader 通道会用 200 包着 401 的 JSON 回来
      if (r.statusCode === 401 || /登录信息无效或已过期/.test(String(r.body || ""))) {
        sawAuth = true;
        lastErr = new Error("401 登录态失效");
        await log("warn", `[request] ${label} 401 登录信息无效或已过期（需 XGSHORT_TOKEN / XGSHORT_COOKIE，或让 Reader 走免登录接口）`);
        continue;
      }
      if (r.statusCode === 200 && r.body && !isBlocked(r.statusCode, r.body)) return { ok: true, body: r.body };
      if (isBlocked(r.statusCode, r.body)) {
        lastErr = new Error(`CF blocked status=${r.statusCode}`);
        await log("warn", `[request] ${label} CF 拦截 status=${r.statusCode} ${cfDiagnose(r.statusCode, r.body)}${label0 ? ` (${label0})` : ""}`);
        continue;
      }
      lastErr = new Error(`HTTP ${r.statusCode}`);
      await log("warn", `[request] ${label} HTTP ${r.statusCode} len=${r.body.length} ${text(r.body).slice(0, 160).replace(/\s+/g, " ")}`);
    } catch (e) {
      lastErr = e;
      await log("warn", `[request] ${label} 异常: ${(e && e.message) || e}`);
    }
  }
  return { ok: false, err: lastErr, auth: sawAuth };
}


/* ---------------- 游客账号自动注册（v2.0.0） ---------------- */

/** 通用单次请求（reader / POST 用；不参与 Chrome TLS 指纹与代理隧道） */
function plainRequest(url, opts) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const mod = u.protocol === "http:" ? http : https;
    const o = opts || {};
    const headers = Object.assign({}, o.headers || {});
    const payload = o.body != null ? Buffer.from(String(o.body), "utf8") : null;
    if (payload && headers["Content-Length"] == null) headers["Content-Length"] = String(payload.length);
    for (const k of Object.keys(headers)) if (headers[k] == null || headers[k] === "undefined") delete headers[k];
    const route = routeFor(u);
    if (route) headers.Host = route.hostHeader;
    const req = mod.request({
      hostname: route ? route.hostname : u.hostname,
      port: route ? route.port : (Number(u.port) || (u.protocol === "http:" ? 80 : 443)),
      ...(route && u.protocol === "https:" ? { servername: route.servername } : {}),
      path: `${u.pathname}${u.search}`,
      method: o.method || "GET",
      headers,
      timeout: o.timeout || TIMEOUT,
      rejectUnauthorized: false,
    }, (res) => {
      const cs = [];
      res.on("data", (c) => cs.push(c));
      res.on("end", () => {
        let buf = Buffer.concat(cs);
        const enc = String(res.headers["content-encoding"] || "").toLowerCase();
        try {
          if (enc === "gzip") buf = zlib.gunzipSync(buf);
          else if (enc === "br") buf = zlib.brotliDecompressSync(buf);
          else if (enc === "deflate") buf = zlib.inflateSync(buf);
        } catch (_) {}
        resolve({ statusCode: res.statusCode || 0, body: buf.toString("utf8"), headers: res.headers || {} });
      });
    });
    req.on("timeout", () => req.destroy(new Error("超时")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** Reader 返回体可能是纯 JSON、markdown 代码块里包着 JSON、或正文里夹着 JSON——尽量取出原始 JSON */
function unwrapReader(raw) {
  const str = String(raw || "").trim();
  if (!str) return "";
  if (str[0] === "{" || str[0] === "[") return str;
  const fence = str.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    const t = fence[1].trim();
    if (t[0] === "{" || t[0] === "[") return t;
  }
  const i = str.indexOf('{"code"');
  if (i >= 0) {
    let depth = 0;
    for (let j = i; j < str.length; j++) {
      const c = str[j];
      if (c === "{") depth++;
      else if (c === "}") { depth--; if (!depth) return str.slice(i, j + 1); }
    }
  }
  return str;
}

/** 公共 Reader 通道：把目标 URL 交给云端 Reader 代取（可绕 Cloudflare 按 IP/地区拦截） */
async function readerGet(target) {
  if (!READER_ON) throw new Error("未开启 Reader 通道");
  let lastErr = null;
  for (const t of READER_TARGETS) {
    const h = {
      "User-Agent": UA,
      Accept: "application/json, text/plain, */*",
      "X-Return-Format": "text",
      "X-Respond-With": "text",
      "X-Engine": "browser",
      "X-Timeout": "25",
    };
    if (READER_KEY) h.Authorization = `Bearer ${READER_KEY}`;
    const url = t.mode === "query" ? `${t.url}${encodeURIComponent(target)}` : `${t.url}${target}`;
    try {
      const r = await plainRequest(url, { headers: h, timeout: TIMEOUT + 15000 });
      if (r.statusCode === 402 || r.statusCode === 429 || r.statusCode === 403) throw new Error(`Reader HTTP ${r.statusCode}`);
      if (r.statusCode !== 200) throw new Error(`Reader HTTP ${r.statusCode}`);
      if (isBlocked(200, r.body)) throw new Error("Reader 返回挑战页");
      const body = unwrapReader(r.body);
      if (!body || body.length < 2) throw new Error("Reader 返回空");
      return { statusCode: 200, body };
    } catch (e) {
      lastErr = e;
      await log("warn", `[request] reader(${t.url.slice(0, 34)}) 失败: ${(e && e.message) || e}`);
    }
  }
  throw lastErr || new Error("Reader 全部失败");
}

/** POST（游客注册用）：直连 → 宿主 SDK → FlareSolverr */
async function postRaw(p, payload) {
  const path0 = p.startsWith("/") ? p : `/${p}`;
  const body = payload === undefined ? "{}" : JSON.stringify(payload);
  let lastErr = null;
  for (const host of HOST_LIST) {
    const url = `${host}${path0}`;
    if (!PROXY_CONF) {
      try {
        const h = buildHeaders({ "Content-Type": "application/json", Accept: "application/json, text/plain, */*" });
        const r = await plainRequest(url, { method: "POST", headers: h, body });
        if (!isBlocked(r.statusCode, r.body)) return r;
        lastErr = new Error(`CF blocked status=${r.statusCode}`);
      } catch (e) { lastErr = e; }
    }
    try {
      if (OmniBox && typeof OmniBox.request === "function") {
        const res = await OmniBox.request(url, {
          method: "POST",
          headers: buildHeaders({ "Content-Type": "application/json" }),
          body,
          data: body,
          timeout: TIMEOUT,
        });
        const r = { statusCode: Number(res && res.statusCode) || 0, body: bodyText(res), headers: (res && res.headers) || {} };
        if (r.statusCode && !isBlocked(r.statusCode, r.body)) return r;
        lastErr = new Error(`SDK HTTP ${r.statusCode}`);
      }
    } catch (e) { lastErr = e; }
    if (FLARE_URL && axios) {
      try {
        const res = await axios.post(FLARE_URL, { cmd: "request.post", url, postData: body, maxTimeout: FLARE_TIMEOUT }, { timeout: FLARE_TIMEOUT + 5000 });
        const d = res && res.data;
        if (d && d.status === "ok" && d.solution) return { statusCode: Number(d.solution.status) || 200, body: text(d.solution.response), headers: d.solution.headers || {} };
        lastErr = new Error(`FlareSolverr post ${d && d.status}`);
      } catch (e) { lastErr = e; }
    }
  }
  throw lastErr || new Error(`POST 失败 ${path0}`);
}

const TOKEN_KEYS = ["token", "accessToken", "access_token", "jwt", "authorization", "authToken", "Authorization"];
const COOKIE_NAMES = ["dfv_token", "token", "access_token", "accessToken", "jwt", "sessionid", "SESSION", "sid"];

/** 从任意层级的响应对象里挑 JWT */
function pickTokenDeep(root, depth = 0, seen = new Set()) {
  if (!root || typeof root !== "object" || depth > 4 || seen.has(root)) return "";
  seen.add(root);
  if (Array.isArray(root)) {
    for (const it of root) { const t = pickTokenDeep(it, depth + 1, seen); if (t) return t; }
    return "";
  }
  for (const k of TOKEN_KEYS) {
    const v = root[k];
    if (typeof v === "string" && v.length > 20 && /^[A-Za-z0-9._-]+$/.test(v)) return v;
  }
  for (const k of Object.keys(root)) {
    const t = pickTokenDeep(root[k], depth + 1, seen);
    if (t) return t;
  }
  return "";
}

function tokenFromBody(body) {
  const s = text(body);
  if (!s) return "";
  try { return pickTokenDeep(JSON.parse(s)); } catch (_) {}
  const m = s.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (m) { try { return pickTokenDeep(JSON.parse(m[1])); } catch (_) {} }
  // 兜底：正文里的 JWT 字面量
  const j = s.match(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/);
  return j ? j[0] : "";
}

function cookieFromResponse(headers, body) {
  const parts = [];
  const sc = headers && (headers["set-cookie"] || headers["Set-Cookie"]);
  const list = Array.isArray(sc) ? sc : (sc ? [String(sc)] : []);
  for (const one of list) {
    const first = String(one).split(";")[0];
    const name = first.split("=")[0].trim();
    if (COOKIE_NAMES.includes(name)) parts.push(first.trim());
  }
  if (parts.length) return parts.join("; ");
  const s = text(body);
  const m = s.match(/"(?:cookie|setCookie|session)"\s*:\s*"([^"]{10,})"/i);
  if (m) return m[1];
  return "";
}

let authInflight = null;
let authFailedAt = 0;
const AUTH_FAIL_BACKOFF = 10 * 60 * 1000;

/** 取（必要时注册）游客凭证；force=true 时忽略现有 token 重新注册 */
async function ensureAuth(force) {
  if (!force && AUTH.token) return true;
  // 失败后退避 10 分钟，避免每个方法都去撞一遍候选端点
  if (!force && authFailedAt && Date.now() - authFailedAt < AUTH_FAIL_BACKOFF) return false;
  if (authInflight) return authInflight;
  authInflight = (async () => {
    if (OmniBox && typeof OmniBox.getCache === "function") {
      try {
        const raw = await Promise.resolve(OmniBox.getCache(AUTH_CACHE_KEY));
        if (raw && !force) {
          const o = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (o && (o.token || o.cookie)) {
            if (o.token) AUTH.token = String(o.token);
            if (o.cookie) AUTH.cookie = String(o.cookie);
            AUTH.source = "cache";
            await log("info", "[auth] 命中缓存游客凭证");
            return true;
          }
        }
      } catch (_) {}
    }
    for (const path of GUEST_PATHS) {
      for (const payload of [{ failed: true }, {}]) {
        try {
          const r = await postRaw(path, payload);
          const token = tokenFromBody(r.body);
          const cookie = cookieFromResponse(r.headers, r.body);
          if (token || cookie) {
            if (token) AUTH.token = token;
            if (cookie) AUTH.cookie = cookie;
            AUTH.source = `guest:${path}`;
            await log("info", `[auth] 游客注册成功 ${path} token=${token ? `${token.slice(0, 16)}…` : "no"} cookie=${cookie ? "yes" : "no"}`);
            if (OmniBox && typeof OmniBox.setCache === "function") {
              try { await Promise.resolve(OmniBox.setCache(AUTH_CACHE_KEY, JSON.stringify({ token: AUTH.token, cookie: AUTH.cookie, at: Date.now() }), AUTH_CACHE_TTL)); } catch (_) {}
            }
            return true;
          }
          await log("info", `[auth] ${path} 未取到凭证 status=${r.statusCode} ${text(r.body).replace(/\s+/g, " ").slice(0, 110)}`);
        } catch (e) {
          await log("info", `[auth] ${path} 失败: ${(e && e.message) || e}`);
        }
      }
    }
    authFailedAt = Date.now();
    await log("warn", "[auth] 游客注册全部失败：如接口仍 401，请把浏览器里的 JWT 填到 XGSHORT_TOKEN（cookie 填 XGSHORT_COOKIE）");
    return false;
  })();
  try { return await authInflight; } finally { authInflight = null; }
}

/** 分类筛选定义：宿主 models.SpiderFilter 要求 map[分类ID] => [] */
function buildFilters(classes) {
  const defs = [{ key: "sort", name: "排序", init: "default", value: [
    { name: "默认", value: "default" },
    { name: "最新", value: "new" },
    { name: "最热", value: "hot" },
  ] }];
  const out = {};
  for (const c of classes || []) out[String(c.type_id)] = defs;
  if (!Object.keys(out).length) out[String(CHANNEL || "1")] = defs;
  return out;
}

async function apiGet(path) {
  const p = path.startsWith("/") ? path : `/${path}`;
  let refreshed = false;
  // 首次进 API 前先拿到游客凭证（有缓存就直接用；失败也只撞一轮）
  if (!AUTH.token && /^\/api\//.test(p)) { try { await ensureAuth(false); } catch (_) {} }
  await log("info", `[v${SCRIPT_VERSION}] proxy=${PROXY_CONF ? `${PROXY_CONF.protocol}://${PROXY_CONF.host}:${PROXY_CONF.port}` : "none"} token=${AUTH.token ? "yes" : "no"}(${AUTH.source || "none"}) cookie=${AUTH.cookie ? "yes" : "no"}`);
  let lastErr = null;
  for (const host of HOST_LIST) {
    const url = `${host}${p}`;
    for (let attempt = 1; attempt <= REQ_MAX_RETRY; attempt++) {
      await log("info", `[request] ${url}${PROXY_CONF ? ` via ${PROXY_CONF.protocol}://${PROXY_CONF.host}:${PROXY_CONF.port}` : " (direct)"}${attempt > 1 ? ` 第${attempt}次` : ""}`);
      const r = await withGate(() => tryOnce(url, attempt > 1 ? `retry#${attempt}` : ""));
      if (r.ok) return r.body;
      lastErr = r.err;
      // 401：先试着注册/续期游客账号，再重打同一个 host（每个 apiGet 只续一次，避免死循环）
      const failMsg = String((r.err && r.err.message) || "");
      if (!refreshed && (r.auth === true || /401|登录信息无效或已过期/.test(failMsg))) {
        refreshed = true;
        if (await ensureAuth(true)) { attempt -= 1; continue; }
      }
      // 只有 CF 拦截/网络异常才退避重试；401/其它 4xx 是确定性的，重试无意义
      const msg = String((r.err && r.err.message) || "");
      const retryable = /CF blocked|ECONNRESET|ETIMEDOUT|socket hang up|EPIPE|HTTP 5\d\d/i.test(msg);
      if (!retryable || attempt === REQ_MAX_RETRY) break;
      const backoff = 1200 * attempt;
      await log("info", `[request] ${backoff}ms 退避后重试（${msg}）`);
      await sleep(backoff);
    }
  }
  const msg0 = String((lastErr && lastErr.message) || "");
  if (/CF blocked/i.test(msg0)) {
    await log("warn", "[net] 直连/代理/Reader/FlareSolverr 全被 Cloudflare 拦下 —— 宿主出口是机房 IP 段。任选一种即可通："
      + "① XGSHORT_PROXY=http://127.0.0.1:7890；② XGSHORT_ORIGIN=https://<源站IP>；"
      + "③ XGSHORT_FLARESOLVERR_URL=http://127.0.0.1:8191/v1；"
      + "④ 从浏览器复制 cf_clearance 到 XGSHORT_COOKIE，并把同一个浏览器的 UA 填 XGSHORT_UA。");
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
  const up = text(o.upStatus) || (o.upCount ? `更新至${o.upCount}集` : "");
  const remarks = [up, o.score ? `${o.score}分` : "", o.playCount ? `${o.playCount}播放` : ""]
    .filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(" · ");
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
  let page = 1, pagecount = 1, hasMore = false, total = 0, size = 0;
  for (const m of modules) {
    if (!m || typeof m !== "object") continue;
    if (m.page != null) page = Number(m.page) || page;
    if (m.totalPage != null) pagecount = Number(m.totalPage) || pagecount;
    if (m.total != null) total = Math.max(total, Number(m.total) || 0);
    if (m.size != null) size = Math.max(size, Number(m.size) || 0);
    if (m.hasMore === true) hasMore = true;
  }
  return { page, pagecount, hasMore, total, size };
}

/* ---------------- 五个 handler ---------------- */

async function home() {
  try {
    const obj = await getJson(`/api/home/gethomemodules?channeid=${encodeURIComponent(CHANNEL)}`);
    const modules = extractModules(obj);
    const list = moduleVideos(modules);
    // 动态分类：取轮播图/模块里出现过的 type，保持内置兜底
    const classes = CLASS_LIST.slice();
    await log("info", `home modules=${modules.length} list=${list.length} channel=${CHANNEL} filters=${Object.keys(buildFilters(classes)).length}`);
    return { class: classes, list, filters: buildFilters(classes) };
  } catch (e) {
    await log("error", `home ${(e && e.message) || e}`);
    return { class: CLASS_LIST.slice(), list: [], filters: buildFilters(CLASS_LIST) };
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
      total: pg.total || (pg.pagecount > 1 ? pg.pagecount * (pg.size || PAGE_DEFAULT) : list.length),
      limit: pg.size || list.length,
      list,
    };
  } catch (e) {
    await log("error", `category ${(e && e.message) || e}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

/** 选集接口：/api/video/episodes?seriesShortId=X&page=1&size=5000（实抓确认） */
/** 从任意对象里挑出「看起来像分集」的数组：元素含播放地址字段 */
function findEpisodeArrays(root, depth = 0, out = [], seen = new Set()) {
  if (!root || typeof root !== "object" || depth > 6 || seen.has(root)) return out;
  seen.add(root);
  if (Array.isArray(root)) {
    // 判据放宽：元素带地址字段【或】带分集 shortId 都算分集数组。
    // xgshort 的分集只有 shortId，只有按地址字段找会全部漏掉。
    const isEpList = root.length && root.some((x) => x && typeof x === "object"
      && (EP_URL_KEYS.some((k) => x[k]) || EP_ID_KEYS.some((k) => x[k])));
    if (isEpList) out.push(root);
    for (const it of root) findEpisodeArrays(it, depth + 1, out, seen);
    return out;
  }
  for (const k of Object.keys(root)) findEpisodeArrays(root[k], depth + 1, out, seen);
  return out;
}

// 地址字段白名单。mediaUrl 必须放在最前：xgshort 的 seriesInfo 就用这个 key
// （`mediaUrl:""`），分集对象极可能同构，之前漏了它才导致 episodes=0。
const EP_URL_KEYS = [
  "mediaUrl", "media_url", "playUrl", "play_url", "videoUrl", "video_url",
  "url", "m3u8", "mp4", "downloadUrl", "download_url", "src", "fileUrl",
  "filePath", "videoPath", "path", "link", "playAddr", "play_addr",
];
// 分集短 ID 字段：xgshort 的选集接口只给每集的 shortId（如 QtEusPH4gXk），
// 播放地址要另外按这一集的 shortId 去换，所以这里必须把它当 playId 保留下来。
const EP_ID_KEYS = ["shortId", "episodeShortId", "epShortId", "seriesShortId", "episodeId", "epId", "id", "vid"];
const EP_NAME_KEYS = ["title", "name", "episodeTitle", "episodeName", "epName", "episode", "sort", "order", "index", "episodeNo", "num"];

/** 取分集列表（原始对象数组） */
function episodeArray(obj) {
  const data = obj && obj.data !== undefined ? obj.data : obj;
  let arr = firstArray(
    data && data.list,
    data && data.episodes,
    data && data.episodeList,
    data && data.videoList,
    data && data.videos,
    Array.isArray(data) ? data : []
  );
  // 结构兜底：已知位置都空时，递归找任意含播放地址/分集 ID 字段的对象数组
  if (!arr.length) {
    const found = findEpisodeArrays(obj);
    if (found.length) arr = found.sort((a, b) => b.length - a.length)[0];
  }
  return arr;
}

/**
 * 把分集数组映射成 { name, url, epId }。
 * url 可能为空——那说明这一集只给了 shortId，播放地址要在 play() 里换。
 */
function mapEpisodes(obj) {
  const arr = episodeArray(obj);
  return arr.map((ep, i) => {
    const e = ep || {};
    const rawUrl = text(pick(e, EP_URL_KEYS));
    const epId = text(pick(e, EP_ID_KEYS));
    const rawName = text(pick(e, EP_NAME_KEYS));
    const name = rawName || `第${i + 1}集`;
    return { name, url: absUrl(rawUrl) || rawUrl, epId };
  }).filter((x) => x.url || x.epId);
}

async function detail(params) {
  const p = (typeof params === "string") ? { videoId: params } : (params || {});
  const id = text(p.videoId || p.vod_id || p.id);
  if (!id) return { list: [] };
  // 先用首页缓存补元数据（选集接口挂了也能显示封面/简介）
  const cached = await findInHomeCache(id);
  let obj = null;
  let eps = [];
  try {
    obj = await getJson(`/api/video/episodes?seriesShortId=${encodeURIComponent(id)}&page=1&size=${EP_SIZE}`);
    eps = mapEpisodes(obj);
    // 诊断：把响应骨架打出来，便于判断选集藏在哪一层
    const shape = describeShape(obj);
    // 把第一集的实际字段名打出来——分集地址/ID 藏在哪个 key 全靠它
    const rawArr = episodeArray(obj);
    const epKeys = rawArr.length ? Object.keys(rawArr[0] || {}).join(",") : "";
    const epSample = rawArr.length ? JSON.stringify(rawArr[0]).slice(0, 400) : "";
    await log("info", `detail id=${id} episodes=${eps.length} resp=${shape}`);
    if (epKeys) await log("info", `detail id=${id} epKeys=[${epKeys}] ep0=${epSample}`);
    if (!eps.length) {
      await log("warn", `detail id=${id} 选集解析为空，响应片段: ${text(JSON.stringify(obj)).slice(0, 300)}`);
    }
  } catch (e) {
    await log("warn", `detail id=${id} 选集接口失败: ${(e && e.message) || e}`);
  }
  const data = obj && obj.data !== undefined ? obj.data : obj;
  const meta = (data && (data.series || data.seriesInfo || data.info)) || data || {};
  const title = text(pick(meta, ["title", "name", "seriesName"]))
    || text(pick(cached || {}, ["vod_name"])) || `西瓜短剧 ${id}`;
  const pic = absUrl(pick(meta, ["coverUrl", "cover", "image", "poster"]))
    || text(pick(cached || {}, ["vod_pic"])) || "";
  const intro = text(pick(meta, ["description", "desc", "intro"]))
    || text(pick(cached || {}, ["vod_content"])) || "";

  // 关键：分集条目可能只有 shortId 没有播放地址（xgshort 就是这种），
  // playId 要优先给 shortId，play() 再按它换出真实地址。
  // 选集完全拿不到时兜底一个 playId=剧集ID 的入口，避免「详情页没有播放按钮」。
  const toPlayId = (e) => e.url || e.epId || "";
  const episodes = eps.length
    ? eps.map((e) => ({ name: e.name, playId: toPlayId(e) })).filter((e) => e.playId)
    : [{ name: "播放", playId: id }];
  const sources = [{ name: "西瓜短剧", episodes }];
  const playUrl = episodes.map((e) => `${e.name}$${e.playId}`).join("#");

  const withUrl = eps.filter((e) => e.url).length;
  await log("info", `detail id=${id} title=${title.slice(0, 30)} episodes=${eps.length} url=${withUrl} epId=${eps.length - withUrl} fallback=${eps.length ? "no" : "yes"}`);
  return {
    list: [{
      vod_id: id,
      vod_name: title,
      vod_pic: pic,
      vod_content: intro,
      vod_remarks: eps.length ? `共${eps.length}集` : (text(pick(cached || {}, ["vod_remarks"])) || "点击播放获取分集"),
      vod_play_sources: sources,
      vod_play_from: "西瓜短剧",
      vod_play_url: playUrl,
    }],
  };
}

/** 描述 JSON 骨架：便于判断分集数据藏在哪一层 */
function describeShape(v, depth = 0, maxDepth = 3) {
  if (v === null || v === undefined) return String(v);
  if (Array.isArray(v)) {
    return depth >= maxDepth ? `[${v.length}]` : `[${v.length}]${v.length ? "(" + describeShape(v[0], depth + 1, maxDepth) + ")" : ""}`;
  }
  if (typeof v === "object") {
    if (depth >= maxDepth) return "{...}";
    const keys = Object.keys(v);
    const show = keys.slice(0, 12);
    return "{" + show.map((k) => `${k}:${describeShape(v[k], depth + 1, maxDepth)}`).join(",") + (keys.length > 12 ? ",..." : "") + "}";
  }
  const t = typeof v;
  if (t === "string") return v.length > 24 ? `"${v.slice(0, 24)}…"` : `"${v}"`;
  return String(v);
}

/** 在首页/分类缓存里找这部剧（detail 兜底元数据用） */
const HOME_CACHE = { at: 0, items: [] };
const HOME_CACHE_TTL = 5 * 60 * 1000;

async function findInHomeCache(id) {
  try {
    if (Date.now() - HOME_CACHE.at > HOME_CACHE_TTL || !HOME_CACHE.items.length) {
      const obj = await getJson(`/api/home/gethomemodules?channeid=${encodeURIComponent(CHANNEL)}`);
      HOME_CACHE.items = moduleVideos(extractModules(obj));
      HOME_CACHE.at = Date.now();
    }
    return HOME_CACHE.items.find((v) => v.vod_id === id) || null;
  } catch (_) { return null; }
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

const MEDIA_RE = /\.(m3u8|mp4|flv|mkv|ts|mov|webm)(\?|#|$)/i;
function looksMedia(u) { return MEDIA_RE.test(String(u || "")); }

function playResult(urls) {
  return {
    urls: urls.map((u) => (typeof u === "string" ? { name: "西瓜短剧", url: u } : u)),
    flag: "西瓜短剧",
    header: { "User-Agent": UA, Referer: `${HOST}/` },
    parse: 0,
  };
}

/**
 * 从任意响应对象全文提取媒体地址——不依赖字段名。
 * 把整个对象 JSON.stringify 后正则捞 http(s) 的 .m3u8/.mp4/.flv 地址，
 * 处理 JSON 里的 \/ 转义。字段名未知时这是最稳的兜底。
 */
function extractMediaUrls(obj) {
  let raw;
  try { raw = typeof obj === "string" ? obj : JSON.stringify(obj); } catch (_) { return []; }
  if (!raw) return [];
  raw = raw.replace(/\\\//g, "/").replace(/&amp;/g, "&");
  const re = /https?:\/\/[^"'\s<>\\]+?\.(?:m3u8|mp4|flv|mkv|ts|mov|webm)(?:\?[^"'\s<>]*)?/gi;
  const out = [];
  const seen = new Set();
  let m;
  while ((m = re.exec(raw)) !== null) {
    const u = m[0].replace(/[,}\\]+$/, "");
    if (!seen.has(u)) { seen.add(u); out.push(u); }
  }
  return out;
}

async function play(params) {
  const p = (typeof params === "string") ? { playId: params } : (params || {});
  const pid = text(p.playId || p.url || p.id);
  if (!pid) return playResult([]);

  // 1) 媒体直链：直接透传
  if (/^https?:\/\//i.test(pid) && looksMedia(pid)) {
    await log("info", `play 直链 ${pid.slice(0, 90)}`);
    return playResult([pid]);
  }

  // 2) 剧集页 URL → 抽 ID
  const seriesId = /^https?:\/\//i.test(pid)
    ? ((pid.match(/\/series\/([A-Za-z0-9]+)/) || [])[1] || "")
    : pid;

  if (seriesId) {
    // 候选请求：pid 可能是分集 shortId（用户点某一集），也可能是剧集 shortId。
    // 两种参数名都试，取第一个能捞出地址的。
    const candidates = [
      `/api/video/episodes?episodeShortId=${encodeURIComponent(seriesId)}&page=1&size=${EP_SIZE}`,
      `/api/video/episodes?seriesShortId=${encodeURIComponent(seriesId)}&page=1&size=${EP_SIZE}`,
    ];
    for (const path of candidates) {
      try {
        const obj = await getJson(path);
        // a) 全文正则捞地址（字段名未知时最稳）
        const found = extractMediaUrls(obj);
        if (found.length) {
          await log("info", `play ${seriesId} ${path.split("?")[0]} 全文提取 ${found.length} 条: ${found[0].slice(0, 90)}`);
          return playResult(found);
        }
        // b) 结构化解析：只取带 URL 的分集
        const eps = mapEpisodes(obj).filter((e) => e.url);
        if (eps.length) {
          await log("info", `play ${seriesId} ${path.split("?")[0]} 结构化 ${eps.length} 集`);
          return playResult(eps.map((e) => ({ name: e.name, url: e.url })));
        }
        await log("warn", `play ${seriesId} ${path.split("?")[0]} 无地址`);
      } catch (e) {
        await log("warn", `play ${path.split("?")[0]} 失败: ${(e && e.message) || e}`);
      }
    }
    // 3) 兜底：抓剧集页 HTML，正则找媒体地址
    try {
      const html = await apiGet(`/series/${encodeURIComponent(seriesId)}`);
      const found = extractMediaUrls(html);
      if (found.length) {
        await log("info", `play ${seriesId} 页面提取 ${found.length} 条`);
        return playResult(found);
      }
      await log("warn", `play ${seriesId} 页面无可提取媒体地址`);
    } catch (e) {
      await log("warn", `play 页面兜底失败: ${(e && e.message) || e}`);
    }
  }

  // 4) 非媒体 URL 交给宿主嗅探
  if (/^https?:\/\//i.test(pid)) {
    await log("info", `play 交给宿主嗅探 ${pid.slice(0, 90)}`);
    return { urls: [{ name: "西瓜短剧", url: pid }], flag: "西瓜短剧", header: { "User-Agent": UA, Referer: `${HOST}/` }, parse: 1 };
  }
  await log("warn", `play 无法解析 ${pid}`);
  return playResult([]);
}

/* ---------------- 导出与启动（必须放在文件末尾：handler 前面还有 const 初始化，
 * 早调用会撞 "Cannot access 'SCRIPT_VERSION' before initialization"） ---------------- */
module.exports = { home, category, detail, search, play };
try {
  if (runner && typeof runner.run === "function") runner.run(module.exports);
  else if (require.main === module) log("warn", "未加载 spider_runner，仅本地调试");
} catch (e) {
  log("error", `runner.run 失败: ${(e && e.message) || e}`);
}
