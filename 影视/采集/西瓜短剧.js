#!/usr/bin/env node
// @name 西瓜短剧
// @author omnibox-spider
// @description 西瓜短剧（xgshort.com / 站群 xiguaduanju.cc 等 74 个备用域名）OmniBox 采集源：自研 netshort 模板纯 SSR。首页 6 个内容块（最受欢迎 + 5 分类 ×10）、分类 /category/{slug}/page/{n}/（36 条/页，pagecount 由「第 N 页 · 共 M 部」推算）、搜索 /search/?keyword=（仅 10 条单页）、详情 /watch/details/{id}-io.html 内嵌 dmWatchMeta + 选集按钮（data-ep-src 直给 /play/{id}/{n}.m3u8，免费集 200/AES-128 cloudfront，付费集 402 金币）、播放 m3u8 直出 parse=0；内置自动游客注册（POST /account/guest {"failed":true} 取 dfv_token JWT）与 CF 拦截域名轮换
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/西瓜短剧.js

/**
 * ============ 西瓜短剧（xgshort.com）OmniBox 采集源 ============
 *
 * 【站点事实（2026-12-16 实测，改代码前先读这段）】
 *  0) xgshort.com 在部分出口 IP 上被 Cloudflare 直接 403「You have been blocked」（不是 JS 挑战，
 *     换 UA / 全套浏览器头 / http / 无 www 都无效）。站方在 https://xgdj.tv/dizhi/ 放了 74 个
 *     备用域名，内容与路由完全一致（xiguaduanju.cc、aixgdj.com、xgdj01.com、xgmgdj.com…）。
 *     本脚本默认域名池 = xgshort.com + 6 个备用域，可用环境变量 XGS_HOSTS 覆盖；
 *     撞到 403/466 会自动换下一个并把成功的记到 HOST_ACTIVE。
 *  1) 全站自研 netshort 模板，纯 SSR HTML，无列表 JSON 接口（只有 /media/cards、/account/*）。
 *  2) 路由：
 *       首页      /                                   ← 6 个 section：最受欢迎(12) + 5 分类 ×10
 *       首页分页  /page/{n}/                          ← 共 119 页
 *       分类      /category/{slug}/                   ← 第 1 页（36 条）
 *                 /category/{slug}/page/{n}/         ← 第 2 页起（?page=2 无效，仍返回第 1 页）
 *       搜索      /search/?keyword={kw}               ← 仅 10 条、无分页（&page=2 结果完全相同）
 *       详情      /watch/details/{id}-io.html         ← 少数剧只有 /watch/details/{id}.html
 *       播放      /play/{id}/{n}.m3u8                 ← m3u8 直链，parse=0
 *  3) 分类只有 5 个（首页导航 + /browse/）：yuandou 西瓜首发、up-zhubo 博主专区、
 *     vip-zone 会员专区、mgdj 魔改剧场、real 真人剧场。子分类只出现在分类页筛选行
 *     （如 real 的 zhenren-xiandai-dushi、mgdj 的 mod-danti），同样走 /category/{slug}/。
 *     ⚠️ 分类页的 ?sort=hot|newest|finished 没有任何效果 → 本脚本不提供 filters。
 *  4) 列表卡片（每页 36 张）：
 *       <article class="drama-card" data-article-id="{id}">
 *         <div class="poster-frame">
 *           <a class="poster" href="/watch/details/{id}.html" aria-label="{标题}" style="…url('…list_placeholder…')">
 *             <img src="https://d34cyn147y57zs.cloudfront.net/dfa03/upload/202609/xxx.jpg" srcset="…" alt="{标题}">
 *         <div class="card-caption"><h3><a href="…">{标题}</a></h3><p class="drama-genre">魔改 · 都市</p>
 *     ⚠️ 封面真图在 img[src]，占位图只出现在 a.poster 的 inline style 里；
 *        alt / a[aria-label] 都能取标题；genre 可能是「A · B」。
 *  5) 分页统计唯一权威：`第 1 页 · 共 150 部`（中间是 ·，不是空格）。
 *     pagecount = ceil(total / 36)，分类「真人剧场」150 部 → 5 页。
 *  6) 【详情】<div id="dmWatchMeta" hidden data-id data-title data-poster data-cover-w data-cover-h
 *     data-eps data-href> 给出 id/标题/封面/集数；<h1 class="ns-watch-info-title"> 是标题；
 *     <title>{片名} 在线观看 - {分类} - 西瓜短剧</title>；JSON-LD 有 articleSection（分类名）；
 *     简介在 <p data-syn-text>；标签在 .ns-watch-info-tags > span。
 *  7) 【选集·核心】div.dm-watch-eps-grid 内每集一个按钮：
 *       <button class="dm-watch-ep is-locked dm-ep-coin" type="button"
 *               data-ep="2" data-ep-src="/play/{id}/2.m3u8" data-ep-title="第2集"
 *               data-ep-free="0" data-pay-method="coin" data-pay-price="68">
 *         <b>2</b><span>第2集</span><em class="dm-watch-ep-badge dm-ep-coin">金币</em><time>04:10</time>
 *     免费集 data-ep-free="1" 且才有 <time>；付费集 is-locked + data-pay-method ∈ coin|vip|points。
 *  8) 【付费现实】抽样 8 部剧里 7 部只免费第 1 集，其余 coin 68 金币（有 1 部连 ep1 都要 402）。
 *     免费集：GET /play/{id}/{n}.m3u8 → 200 application/vnd.apple.mpegurl，**不需要 Cookie/Referer**；
 *     付费集：402 且 0 字节（游客号 /account/assets 为 null，注册游客**不能**解锁付费集）。
 *     playlist 里 KEY 与分段都是 cloudfront 绝对地址（auth_key 约 1 小时有效，每次取 m3u8 重新签发），
 *     实测 key 200/16B、seg_000.ts 206 2064B → 直接 parse=0 交给播放器。
 *  9) 【游客注册·用户要求】POST /account/guest
 *       {}              → {"code":0,"data":{"credentialInstruction":{"action":"ACQUIRE",…}}}（不建号）
 *       {"failed":true} → 建号成功：data.isGuest=true、data.id、data.username，响应 Set-Cookie
 *                         dfv_token=JWT(HS384, exp≈15 天) + __Host-df_dc_old_session/browser。
 *     带 Cookie 访问 /account/me 可验号。本脚本在首次抓取时自动注册，token 落 OmniBox 缓存。
 *
 * 【v1.1.0 修复】宿主报 `json: cannot unmarshal string into Go value of type models.SpiderHomeResponse`：
 *   (a) 缺 `require("omnibox_sdk")` / `require("spider_runner")` 与 `runner.run(module.exports)`，
 *       宿主拿不到 handler；(b) 宿主 SDK 的 log 会写 stdout 污染响应 JSON。
 *   现补 runner 注册 + 双层 stdout 守卫（process.stdout.write + fs.writeSync fd1）。
 *
 * 【环境变量】
 *   XGS_HOSTS      域名池，逗号分隔（默认 xgshort.com + 6 个备用域）
 *   XGS_HOST       单域名（兼容旧写法，等价于 XGS_HOSTS）
 *   XGS_GUEST=0    关闭自动游客注册
 *   XGS_CACHE_TTL  列表/详情缓存秒数（默认 240）
 *   XGS_DEBUG=1    打印详细日志
 */


/* ------------------------------------------------------------------ *
 * stdout 消毒守卫（必须在 require("omnibox_sdk") 之前安装）
 * 宿主通过 node 子进程 stdout 读 handler 返回的 JSON；部分宿主版本的
 * omnibox_sdk.log 会把日志以 JSON.stringify(字符串) 写进同一个 stdout，
 * Go 侧先读到字符串就报：
 *   json: cannot unmarshal string into Go value of type models.SpiderHomeResponse
 * 规则：完整 JSON 且为 string/number/boolean/null、或纯文本行 -> stderr；
 *       完整 JSON 且为 object/array（且不是 {level,message} 日志信封）-> stdout。
 * 双层：process.stdout.write + fs.writeSync/write 的 fd 1 重定向。
 * ------------------------------------------------------------------ */
(function installStdoutGuard() {
  try {
    if (typeof process === "undefined" || !process || !process.stdout || process.stdout.__xgsGuard) return;
    process.stdout.__xgsGuard = true;
    try {
      const fs = require("fs");
      if (fs && !fs.__xgsFdGuard) {
        fs.__xgsFdGuard = true;
        const origWriteSync = fs.writeSync.bind(fs);
        const origWrite = fs.write.bind(fs);
        fs.writeSync = function (fd, ...rest) { if (fd === 1) fd = 2; return origWriteSync(fd, ...rest); };
        fs.write = function (fd, ...rest) { if (fd === 1) fd = 2; return origWrite(fd, ...rest); };
      }
    } catch (_) {}
    const origOut = process.stdout.write.bind(process.stdout);
    const origErr = process.stderr.write.bind(process.stderr);
    const state = { inJson: false, pending: "" };
    const toErr = (chunk, encoding, cb) => { try { return origErr(chunk, encoding, cb); } catch (_) { return true; } };
    const parseOk = (t) => { try { JSON.parse(t); return true; } catch (_) { return false; } };
    const looksJson = (t) => /^\s*\{/.test(t) || /^\s*\[\s*(?:\{|-?\d|"|true|false|null|\])/.test(t);
    const looksScalar = (t) => /^\s*"/.test(t) || /^\s*(?:-?\d+(?:\.\d+)?|true|false|null)\s*$/.test(t);
    const LOG_KEYS = new Set(["level", "message", "msg", "time", "timestamp", "ts", "logger", "caller", "error", "stack"]);
    const isLogEnvelope = (v) => {
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const keys = Object.keys(v);
      if (!keys.length) return false;
      if (!keys.every((k) => LOG_KEYS.has(k))) return false;
      return keys.includes("level") || keys.includes("message") || keys.includes("msg");
    };
    const MAX_PENDING = 4 * 1024 * 1024;
    const flushPending = () => {
      if (!state.pending) return;
      const text2 = state.pending;
      state.pending = "";
      if (parseOk(text2)) {
        let v;
        try { v = JSON.parse(text2); } catch (_) { v = undefined; }
        if (v !== null && typeof v === "object" && !isLogEnvelope(v)) { origOut(text2); return; }
      }
      toErr(text2);
    };
    process.stdout.write = function (chunk, encoding, cb) {
      const text2 = String(chunk == null ? "" : chunk);
      if (state.inJson) {
        state.pending += text2;
        if (parseOk(state.pending)) { state.inJson = false; flushPending(); }
        else if (state.pending.length > MAX_PENDING) { state.inJson = false; flushPending(); }
        return true;
      }
      if (looksScalar(text2)) return toErr(chunk, encoding, cb);
      if (looksJson(text2)) {
        if (parseOk(text2)) {
          let v;
          try { v = JSON.parse(text2); } catch (_) { v = undefined; }
          if (v !== null && typeof v === "object" && !isLogEnvelope(v)) return origOut(chunk, encoding, cb);
          return toErr(chunk, encoding, cb);
        }
        state.inJson = true;
        state.pending = text2;
        return true;
      }
      return toErr(chunk, encoding, cb);
    };
    if (typeof process.on === "function") {
      process.on("exit", () => { if (state.inJson && state.pending) { state.inJson = false; flushPending(); } });
    }
  } catch (_) {}
})();

let OmniBox = null;
let runner = null;
try { OmniBox = require('omnibox_sdk'); } catch (_) { OmniBox = null; }
try { runner = require('spider_runner'); } catch (_) { runner = null; }
if (!OmniBox && typeof global !== 'undefined' && global.OmniBox) OmniBox = global.OmniBox;
if (!OmniBox) OmniBox = { log() {}, getCache: async () => null, setCache: async () => {} };

const https = require('node:https');
const http = require('node:http');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = 15000;
const PAGE_LIMIT = 36;
const CACHE_TTL = Math.max(30, Number(process.env.XGS_CACHE_TTL) || 240);
const GUEST_ON = String(process.env.XGS_GUEST || '1') !== '0';
const DEBUG = String(process.env.XGS_DEBUG || '') === '1';
const CACHE_PREFIX = 'xgshort:v100';

function log(level, msg) {
  const line = `[西瓜短剧] ${msg}`;
  try {
    if (typeof OmniBox !== 'undefined' && OmniBox && typeof OmniBox.log === 'function') {
      OmniBox.log(level, line);
      return;
    }
  } catch (_) { /* ignore */ }
  try { process.stderr.write(line + '\n'); } catch (_) { /* ignore */ }
}
const dbg = (msg) => { if (DEBUG) log('info', msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const md5 = (s) => crypto.createHash('md5').update(String(s)).digest('hex');

/* ---------------- 域名池 / 拦截识别 ---------------- */

const DEFAULT_HOSTS = [
  'https://www.xgshort.com',
  'https://xiguaduanju.cc',
  'https://aixgdj.com',
  'https://xgdj01.com',
  'https://xgmgdj.com',
  'https://xiguaduanju.net',
  'https://xiguaduanjusp.com',
];

function normalizeHost(h) {
  let s = String(h || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s.replace(/\/+$/, '');
}

function parseHosts() {
  const raw = process.env.XGS_HOSTS || process.env.XGS_HOST || '';
  const list = String(raw).split(/[\s,;|]+/).map(normalizeHost).filter(Boolean);
  const out = [];
  for (const h of (list.length ? list : DEFAULT_HOSTS)) if (!out.includes(h)) out.push(h);
  return out.length ? out : DEFAULT_HOSTS.slice();
}

const HOSTS = parseHosts();
let HOST_ACTIVE = normalizeHost(process.env.XGS_HOST_ACTIVE || '') || HOSTS[0];
let hostIdx = Math.max(0, HOSTS.indexOf(HOST_ACTIVE));
// 详情页 data-dz-list 里能捞到最新备用域，运行时补进池子
const HOST_EXTRA = [];

function allHosts() {
  const out = [];
  for (const h of [HOST_ACTIVE, ...HOSTS, ...HOST_EXTRA]) if (h && !out.includes(h)) out.push(h);
  return out;
}

function rotateHost() {
  const list = HOSTS;
  hostIdx = (hostIdx + 1) % list.length;
  HOST_ACTIVE = list[hostIdx];
  return HOST_ACTIVE;
}

function learnHosts(html) {
  const m = /data-dz-list="([^"]+)"/.exec(String(html || ''));
  if (!m) return;
  for (const d of m[1].split(',')) {
    const u = normalizeHost(d);
    if (!u) continue;
    if (HOSTS.includes(u) || HOST_EXTRA.includes(u)) continue;
    HOST_EXTRA.push(u);
  }
  if (HOST_EXTRA.length) dbg(`学到备用域名 ${HOST_EXTRA.length} 个: ${HOST_EXTRA.slice(0, 5).join(' ')}`);
}

const BLOCK_RE = /Attention Required|Sorry, you have been blocked|cf-mitigated|challenge-platform|Just a moment|Enable JavaScript and cookies to continue/i;
function isBlocked(status, body) {
  if (status === 403 || status === 429 || status === 466 || status === 503 || status === 520) return true;
  const head = String(body || '').slice(0, 4000);
  return BLOCK_RE.test(head);
}

/* ---------------- 缓存 ---------------- */

const MEM = new Map();
function cacheKey(kind, raw) {
  return `${CACHE_PREFIX}:${kind}:${md5(raw)}`;
}
async function getCached(kind, raw) {
  const key = cacheKey(kind, raw);
  const mem = MEM.get(key);
  if (mem && mem.expire > Date.now()) return mem.value;
  try {
    if (typeof OmniBox !== 'undefined' && OmniBox && typeof OmniBox.getCache === 'function') {
      const v = await OmniBox.getCache(key);
      if (v && typeof v === 'string' && v.length > 200) {
        MEM.set(key, { value: v, expire: Date.now() + CACHE_TTL * 1000 });
        return v;
      }
    }
  } catch (_) { /* ignore */ }
  return null;
}
async function setCached(kind, raw, value, ttl) {
  if (!value) return;
  const key = cacheKey(kind, raw);
  MEM.set(key, { value, expire: Date.now() + (ttl || CACHE_TTL) * 1000 });
  try {
    if (typeof OmniBox !== 'undefined' && OmniBox && typeof OmniBox.setCache === 'function') {
      await OmniBox.setCache(key, value, ttl || CACHE_TTL);
    }
  } catch (_) { /* ignore */ }
}

/* ---------------- HTTP（零依赖原生实现） ---------------- */

const COOKIE = new Map();

function cookieHeader() {
  if (!COOKIE.size) return '';
  return Array.from(COOKIE.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

function absorbCookies(setCookie) {
  for (const line of (setCookie || [])) {
    const seg = String(line).split(';')[0];
    const i = seg.indexOf('=');
    if (i <= 0) continue;
    const k = seg.slice(0, i).trim();
    const v = seg.slice(i + 1).trim();
    if (!k || /^(expires|max-age|path|domain|secure|httponly|samesite)$/i.test(k)) continue;
    if (/^(deleted|)$/i.test(v)) COOKIE.delete(k);
    else COOKIE.set(k, v);
  }
}

function baseHeaders(url, opt) {
  const h = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Upgrade-Insecure-Requests': '1',
    'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': opt && opt.json ? 'empty' : 'document',
    'sec-fetch-mode': opt && opt.json ? 'cors' : 'navigate',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-user': opt && opt.json ? undefined : '?1',
    'Referer': (opt && opt.referer) || (new URL(url).origin + '/'),
  };
  if (opt && opt.json) h['Content-Type'] = 'application/json';
  const ck = cookieHeader();
  if (ck) h['Cookie'] = ck;
  const merged = Object.assign(h, (opt && opt.headers) || {});
  for (const k of Object.keys(merged)) {
    if (merged[k] === undefined || merged[k] === null || merged[k] === '') delete merged[k];
  }
  return merged;
}

function decodeBody(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  try {
    if (enc.includes('br')) return zlib.brotliDecompressSync(buf);
    if (enc.includes('gzip')) return zlib.gunzipSync(buf);
    if (enc.includes('deflate')) return zlib.inflateSync(buf);
  } catch (_) { /* 有些站点标了 gzip 实际没压 */ }
  return buf;
}

function once(url, opt) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error('无效 URL: ' + url)); return; }
    const isHttps = u.protocol === 'https:';
    const mod = isHttps ? https : http;
    const body = opt && opt.body != null ? Buffer.from(String(opt.body), 'utf8') : null;
    const headers = baseHeaders(url, opt);
    if (body) headers['Content-Length'] = String(body.length);
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: (opt && opt.method) || (body ? 'POST' : 'GET'),
      headers,
      servername: isHttps ? u.hostname : undefined,
      rejectUnauthorized: false,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        let text = '';
        try { text = decodeBody(raw, res.headers['content-encoding']).toString('utf8'); } catch (_) { text = raw.toString('utf8'); }
        resolve({
          status: res.statusCode || 0,
          headers: res.headers || {},
          setCookie: res.headers['set-cookie'] || [],
          text,
          bytes: raw.length,
        });
      });
    });
    req.setTimeout(TIMEOUT, () => { req.destroy(new Error('请求超时 ' + TIMEOUT + 'ms')); });
    req.on('error', (e) => reject(e));
    if (body) req.write(body);
    req.end();
  });
}

async function rawRequest(url, opt) {
  let res = await once(url, opt);
  absorbCookies(res.setCookie);
  let hops = 0;
  while (hops < 3 && [301, 302, 303, 307, 308].includes(res.status)) {
    const loc = res.headers.location;
    if (!loc) break;
    const next = new URL(loc, url).toString();
    dbg(`redirect ${res.status} -> ${next}`);
    const o = Object.assign({}, opt);
    if (res.status === 303 || (res.status <= 302 && (opt && opt.method) === 'POST')) {
      o.method = 'GET';
      o.body = null;
    }
    res = await once(next, o);
    absorbCookies(res.setCookie);
    hops += 1;
  }
  return res;
}

/* ---------------- 游客注册 ---------------- */

let guestToken = '';
let guestInfo = null;

async function ensureGuest(force) {
  if (!GUEST_ON) return guestToken;
  if (!force && guestToken) return guestToken;
  const cached = await getCached('guest', 'token');
  if (cached && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(cached)) {
    guestToken = cached;
    COOKIE.set('dfv_token', cached);
    dbg('复用缓存游客 token');
    return guestToken;
  }
  const hosts = allHosts();
  for (const host of hosts.slice(0, 3)) {
    try {
      const res = await rawRequest(host + '/account/guest', {
        method: 'POST',
        json: true,
        body: JSON.stringify({ failed: true }),
        headers: { 'Accept': 'application/json, text/plain, */*', 'Origin': host, 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' },
      });
      if (isBlocked(res.status, res.text)) { log('warn', `游客注册被拦截 HTTP ${res.status} @ ${host}`); rotateHost(); continue; }
      let data = null;
      try { data = JSON.parse(res.text); } catch (_) { /* ignore */ }
      const tok = COOKIE.get('dfv_token') || '';
      if (data && data.code === 0 && tok) {
        guestToken = tok;
        guestInfo = data.data || null;
        await setCached('guest', 'token', tok, 12 * 86400);
        log('info', `游客已注册 id=${guestInfo && guestInfo.id} isGuest=${guestInfo && guestInfo.isGuest} nick=${guestInfo && guestInfo.nickname}`);
        return guestToken;
      }
      const ins = data && data.data && data.data.credentialInstruction;
      log('warn', `游客注册未拿到 token（code=${data && data.code} action=${ins && ins.action}）@ ${host}`);
    } catch (e) {
      log('warn', `游客注册失败 @ ${host}: ${e && e.message}`);
    }
  }
  if (!guestToken) log('warn', '游客注册失败，继续匿名抓取（公开列表/详情不受影响）');
  return guestToken;
}

/* ---------------- 页面抓取 ---------------- */

async function fetchPage(pathname, opt) {
  const ttl = (opt && opt.ttl) || CACHE_TTL;
  const key = (opt && opt.noCache) ? null : pathname;
  if (key) {
    const cached = await getCached('page', key);
    if (cached) return cached;
  }
  const hosts = allHosts();
  let lastErr = null;
  for (let i = 0; i < Math.min(hosts.length, 5); i += 1) {
    const host = hosts[i];
    const url = host + pathname;
    try {
      const res = await rawRequest(url);
      if (res.status === 200 && res.text && res.text.length > 500) {
        if (host !== HOST_ACTIVE) { HOST_ACTIVE = host; hostIdx = Math.max(0, HOSTS.indexOf(host)); dbg(`切换到可用域名 ${host}`); }
        learnHosts(res.text);
        if (key) await setCached('page', key, res.text, ttl);
        return res.text;
      }
      if (res.status === 404) { lastErr = new Error('HTTP 404 @ ' + url); continue; }
      if (isBlocked(res.status, res.text)) {
        log('warn', `域名被拦 HTTP ${res.status} @ ${host}，换下一个`);
        rotateHost();
        lastErr = new Error('HTTP ' + res.status + ' @ ' + url);
        await sleep(120);
        continue;
      }
      lastErr = new Error('HTTP ' + res.status + ' @ ' + url);
    } catch (e) {
      lastErr = e;
      dbg(`抓取异常 @ ${host}: ${e && e.message}`);
      rotateHost();
    }
  }
  throw lastErr || new Error('页面抓取失败 @ ' + pathname);
}

/* ---------------- 文本工具 ---------------- */

function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');
}

function clean(s) {
  return decodeEntities(String(s == null ? '' : s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attr(html, name) {
  const m = new RegExp(name + '="([^"]*)"').exec(String(html || ''));
  return m ? decodeEntities(m[1]) : '';
}

function absUrl(p, host) {
  const s = String(p || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return 'https:' + s;
  return (host || HOST_ACTIVE) + (s.startsWith('/') ? s : '/' + s);
}

function safePic(src, host) {
  const s = String(src || '').trim();
  if (!s || s.startsWith('data:')) return '';
  if (/list_placeholder|placeholder\.(png|jpg|jpeg|webp)|loading\.gif/i.test(s)) return '';
  return absUrl(s, host);
}

/* ---------------- 解析 ---------------- */

function parseCards(html, host) {
  const out = [];
  const seen = new Set();
  const re = /<article class="drama-card"([\s\S]*?)<\/article>/g;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    const block = m[1];
    const id = attr(block, 'data-article-id') || (/\/watch\/details\/([a-z0-9]+)(?:-io)?\.html/i.exec(block) || [])[1] || '';
    if (!id || seen.has(id)) continue;
    const href = (/<a[^>]+class="poster"[^>]+href="([^"]+)"/.exec(block) || /href="(\/watch\/details\/[^"]+)"/.exec(block) || [])[1] || '';
    const imgM = /<img\s+[^>]*src="([^"]+)"/.exec(block) || /<img\s+[^>]*data-src="([^"]+)"/.exec(block);
    const name = clean(
      (/<h3[\s\S]{0,200}?<a[^>]*>([\s\S]*?)<\/a>/.exec(block) || [])[1]
      || attr(block, 'alt')
      || attr(block, 'aria-label')
      || id
    );
    const genre = clean((/<p class="drama-genre"[^>]*>([\s\S]*?)<\/p>/.exec(block) || [])[1] || '');
    seen.add(id);
    out.push({
      vod_id: id,
      vod_name: name,
      vod_pic: safePic(imgM && imgM[1], host),
      vod_remarks: genre,
      type_name: genre,
      vod_href: absUrl(href, host),
    });
  }
  return out;
}

function parsePageInfo(html) {
  const m = /第\s*(\d+)\s*页\s*·\s*共\s*([\d,]+)\s*部/.exec(String(html || ''));
  if (m) {
    const total = Number(m[2].replace(/,/g, '')) || 0;
    return { page: Number(m[1]) || 1, total, pagecount: Math.max(1, Math.ceil(total / PAGE_LIMIT)) };
  }
  const p = /<strong>\s*(\d+)\s*<i>\s*\/\s*<\/i>\s*(\d+)\s*<\/strong>/.exec(String(html || ''));
  if (p) return { page: Number(p[1]) || 1, total: 0, pagecount: Math.max(1, Number(p[2]) || 1) };
  return { page: 1, total: 0, pagecount: 1 };
}

function pageResult(list, page, pagecount, total) {
  const pc = Math.max(1, Number(pagecount) || 1);
  return {
    page: Number(page) || 1,
    pagecount: pc,
    limit: PAGE_LIMIT,
    total: Number(total) || (list.length ? pc * PAGE_LIMIT : 0),
    list: list || [],
  };
}

/* ---------------- 五大方法 ---------------- */

async function home(params, context) {
  await ensureGuest();
  let html;
  try {
    html = await fetchPage('/');
  } catch (e) {
    log('error', `首页抓取失败: ${e && e.message}`);
    return { class: [], list: [] };
  }
  const host = HOST_ACTIVE;
  const chunks = html.split(/<section class="content-section/).slice(1);
  const classes = [];
  const list = [];
  const seen = new Set();
  for (const chunk of chunks) {
    const head = (/<h[12][^>]*>([\s\S]{0,160}?)<\/h[12]>/.exec(chunk) || [])[1] || '';
    const title = clean(head);
    const slug = (/\/category\/([a-z0-9\-]+)\//i.exec(head) || [])[1] || '';
    const cards = parseCards(chunk.slice(0, 200000), host);
    if (slug && !classes.some((c) => c.type_id === slug)) classes.push({ type_id: slug, type_name: title || slug });
    for (const v of cards) {
      if (seen.has(v.vod_id)) continue;
      seen.add(v.vod_id);
      v.vod_remarks = title ? `${title} · ${v.vod_remarks || ''}`.replace(/ ·\s*$/, '') : v.vod_remarks;
      list.push(v);
    }
  }
  if (!classes.length) {
    for (const c of [['yuandou', '西瓜首发'], ['up-zhubo', '博主专区'], ['vip-zone', '会员专区'], ['mgdj', '魔改剧场'], ['real', '真人剧场']]) {
      classes.push({ type_id: c[0], type_name: c[1] });
    }
  }
  classes.unshift({ type_id: 'home', type_name: '推荐' });
  log('info', `首页 ${list.length} 条 / ${classes.length} 分类`);
  return { class: classes, list, filters: {} };
}

async function category(params) {
  const p = params || {};
  const slugRaw = String(p.categoryId || p.type_id || p.id || '').trim();
  const slug = /^[a-z0-9\-_]+$/i.test(slugRaw) ? slugRaw : (slugRaw ? slugRaw.split('/').filter(Boolean).pop() : '');
  const page = Math.max(1, Number(p.page || p.pageNum || p.pg || 1) || 1);
  const isHome = !slug || slug === 'home' || slug === 'index' || slug === 'recommend';
  const path = isHome
    ? (page > 1 ? `/page/${page}/` : '/')
    : `/category/${slug}/${page > 1 ? `page/${page}/` : ''}`;
  let html;
  try {
    html = await fetchPage(path);
  } catch (e) {
    log('error', `分类 ${slug || 'home'} 第 ${page} 页抓取失败: ${e && e.message}`);
    return pageResult([], page, 1, 0);
  }
  const cards = parseCards(html, HOST_ACTIVE);
  const info = parsePageInfo(html);
  log('info', `分类 ${slug || 'home'} 第 ${page}/${info.pagecount} 页 → ${cards.length} 条（共 ${info.total} 部）`);
  return pageResult(cards, page, info.pagecount, info.total);
}

function parseEpisodes(html, id) {
  const out = [];
  const re = /<button class="dm-watch-ep([^"]*)"([\s\S]{0,700}?)<\/button>/g;
  let m;
  const PAY_NAME = { coin: '金币', vip: '会员', points: '积分' };
  while ((m = re.exec(String(html || ''))) !== null) {
    const cls = m[1] || '';
    const body = m[2] || '';
    const n = Number(attr(body, 'data-ep') || 0) || (out.length + 1);
    const free = String(attr(body, 'data-ep-free') || '0') === '1';
    const src = attr(body, 'data-ep-src');
    const epTitle = clean(attr(body, 'data-ep-title') || (/\<span\>([^<]*)<\/span>/.exec(body) || [])[1] || `第${n}集`);
    const payMethod = attr(body, 'data-pay-method');
    const payPrice = attr(body, 'data-pay-price');
    const locked = /is-locked/.test(cls) || !free;
    const duration = clean((/<time>([^<]*)<\/time>/.exec(body) || [])[1] || '');
    let name = epTitle || `第${n}集`;
    if (locked) {
      const tagName = PAY_NAME[payMethod] || '付费';
      name = `${name}·${tagName}${payPrice && payPrice !== '0' ? payPrice : ''}`;
    } else if (duration) {
      name = `${name}`;
    }
    const playPath = src || `/play/${id}/${n}.m3u8`;
    out.push({ n, name, playId: `${id}|${n}`, src: playPath, free: !locked, payMethod, payPrice, duration });
  }
  return out;
}

async function detail(params) {
  const p = params || {};
  const raw = String(p.videoId || p.vod_id || p.id || p.ids || '').trim();
  if (!raw) { log('error', 'detail 缺少 videoId'); return { list: [] }; }
  let id = raw;
  let givenSuffix = false;
  const mUrl = /\/watch\/details\/([a-z0-9]+)(-io)?(?:\.html)?/i.exec(raw);
  if (mUrl) { id = mUrl[1]; givenSuffix = !!mUrl[2]; }
  else if (/^https?:\/\//i.test(raw)) { log('error', `无法识别的详情地址 ${raw}`); return { list: [] }; }
  else { id = raw.replace(/-io$/i, '').replace(/\.html$/i, ''); }
  const paths = [];
  if (givenSuffix || /-io$/i.test(raw)) paths.push(`/watch/details/${id}-io.html`, `/watch/details/${id}.html`);
  else paths.push(`/watch/details/${id}-io.html`, `/watch/details/${id}.html`);

  let html = null;
  let lastErr = null;
  for (const path of paths) {
    try {
      html = await fetchPage(path, { ttl: CACHE_TTL * 2 });
      if (html && html.includes('dmWatchMeta')) break;
      html = null;
    } catch (e) { lastErr = e; dbg(`详情候选失败 ${path}: ${e && e.message}`); }
  }
  if (!html) {
    log('error', `详情抓取失败 ${id}: ${lastErr && lastErr.message}`);
    return { list: [] };
  }

  const metaBlock = (/<div id="dmWatchMeta"([^>]*)>/.exec(html) || [])[1] || '';
  const epsMeta = Number(attr(metaBlock, 'data-eps') || 0) || 0;
  const name = clean(attr(metaBlock, 'data-title') || (/<h1[^>]*class="ns-watch-info-title"[^>]*>([\s\S]*?)<\/h1>/.exec(html) || [])[1] || id);
  const pic = absUrl(attr(metaBlock, 'data-poster'), HOST_ACTIVE);
  const desc = clean((/<p[^>]*data-syn-text[^>]*>([\s\S]*?)<\/p>/.exec(html) || [])[1] || (/(?:property|name)="(?:og:)?description"\s+content="([^"]*)"/.exec(html) || [])[1] || '');
  const typeName = clean((/"articleSection"\s*:\s*"([^"]*)"/.exec(html) || [])[1] || (/- ([^-<]{2,20}) - 西瓜短剧/.exec((/<title>([^<]*)/.exec(html) || [])[1] || '') || [])[1] || '');
  const tagsBlock = (/class="ns-watch-info-tags"[^>]*>([\s\S]{0,600}?)<\/div>/.exec(html) || [])[1] || '';
  const tags = [];
  let tm;
  const tre = /<span[^>]*>([^<]{1,20})<\/span>/g;
  while ((tm = tre.exec(tagsBlock)) !== null) {
    const t = clean(tm[1]);
    if (t && !tags.includes(t)) tags.push(t);
  }
  const eps = parseEpisodes(html, id);
  const freeCount = eps.filter((e) => e.free).length;
  const genres = [];
  let d = (/\<div class="card-caption"[\s\S]{0,200}?drama-genre"[^>]*>([^<]*)</.exec(html) || [])[1];
  if (d) for (const g of String(d).split('·')) if (clean(g)) genres.push(clean(g));

  const episodes = eps.length
    ? eps.map((e) => ({ name: e.name, playId: e.playId }))
    : [{ name: '正片', playId: `${id}|1` }];

  const vod = {
    vod_id: id,
    vod_name: name,
    vod_pic: pic,
    vod_content: desc || `${name}（西瓜短剧）`,
    vod_remarks: epsMeta ? `共${epsMeta}集 · 免费${freeCount}集` : (eps.length ? `共${eps.length}集` : ''),
    type_id: '',
    type_name: typeName,
    vod_tag: tags.join(','),
    vod_year: (/"datePublished"\s*:\s*"(\d{4})/.exec(html) || [])[1] || '',
    vod_area: '',
    vod_lang: '',
    vod_director: '',
    vod_actor: '',
    vod_version: '',
    vod_duration: '',
    vod_play_sources: [{ name: '西瓜短剧', episodes }],
    vod_play_from: '西瓜短剧',
    vod_play_url: episodes.map((e) => `${e.name}$${e.playId}`).join('#'),
  };
  log('info', `详情 ${id} 《${name}》 ${episodes.length} 集（免费 ${freeCount}）分类=${typeName || '-'}`);
  return { list: [vod] };
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.k || '').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (!kw) return pageResult([], 1, 1, 0);
  if (page > 1) return pageResult([], 1, 1, 0); // 站点搜索结果只有 1 页
  const path = `/search/?keyword=${encodeURIComponent(kw)}`;
  let html;
  try {
    html = await fetchPage(path);
  } catch (e) {
    log('error', `搜索「${kw}」失败: ${e && e.message}`);
    return pageResult([], 1, 1, 0);
  }
  const cards = parseCards(html, HOST_ACTIVE);
  log('info', `搜索「${kw}」→ ${cards.length} 条`);
  return pageResult(cards, 1, 1, cards.length);
}

async function play(params) {
  const p = params || {};
  const raw = String(p.playId || p.url || p.id || '').trim();
  if (!raw) { log('error', 'play 缺少 playId'); return { parse: 0, urls: [], flag: '西瓜短剧' }; }
  let target = '';
  if (/^https?:\/\/.+\/play\/[a-z0-9]+\/\d+\.m3u8/i.test(raw)) {
    target = raw;
  } else if (/^\/play\/[a-z0-9]+\/\d+\.m3u8/i.test(raw)) {
    target = absUrl(raw, HOST_ACTIVE);
  } else {
    const m = /^([a-z0-9]+)[|#\-\/:]+(\d+)$/i.exec(raw) || /([a-z0-9]{6,})[^\d]*?(\d+)\s*$/.exec(raw);
    if (!m) { log('error', `无法识别的 playId: ${raw}`); return { parse: 0, urls: [], flag: '西瓜短剧' }; }
    target = `${HOST_ACTIVE}/play/${m[1]}/${m[2]}.m3u8`;
  }
  let ok = false;
  let status = 0;
  try {
    const res = await rawRequest(target, { headers: { Range: 'bytes=0-1023', Accept: '*/*', Referer: HOST_ACTIVE + '/' } });
    status = res.status;
    ok = (status === 200 || status === 206) && /#EXTM3U/.test(res.text || '');
  } catch (e) {
    log('warn', `播放地址校验异常: ${e && e.message}`);
  }
  if (!ok) {
    // 换域名重试一次
    const hosts = allHosts().filter((h) => h !== HOST_ACTIVE);
    for (const h of hosts.slice(0, 2)) {
      const alt = target.replace(/^https?:\/\/[^/]+/i, h);
      try {
        const res = await rawRequest(alt, { headers: { Range: 'bytes=0-1023', Accept: '*/*', Referer: h + '/' } });
        if ((res.status === 200 || res.status === 206) && /#EXTM3U/.test(res.text || '')) {
          target = alt; status = res.status; ok = true;
          HOST_ACTIVE = h;
          break;
        }
      } catch (_) { /* ignore */ }
    }
  }
  if (!ok) {
    if (status === 402) log('warn', `本集为付费集（金币），站点返回 402：${target}`);
    else log('warn', `播放地址不可用（HTTP ${status}）：${target}`);
  }
  return {
    parse: 0,
    flag: '西瓜短剧',
    urls: [{ name: ok ? '原画' : '原画(可能需解锁)', url: target }],
    header: { 'User-Agent': UA, 'Referer': HOST_ACTIVE + '/' },
  };
}

/* ---------------- 导出 ---------------- */

module.exports = { home, category, detail, search, play };

// 交给宿主 runner 注册方法（缺这一步宿主拿不到 handler，会报
// "json: cannot unmarshal string into Go value of type models.SpiderHomeResponse"）
if (runner && typeof runner.run === 'function') {
  try { runner.run(module.exports); } catch (e) { log('error', 'runner.run 失败: ' + (e && e.message)); }
} else if (require.main === module) {
  // 本地直跑：node 西瓜短剧.js home '{"key":"value"}'（仅调试用）
  (async () => {
    const fn = process.argv[2] || 'home';
    const params = process.argv[3] ? JSON.parse(process.argv[3]) : { keyword: '娇妻', videoId: 'f9693b8abd034434', categoryId: 'real', page: 1 };
    const out = await module.exports[fn](params, {});
    process.stderr.write(JSON.stringify(out).slice(0, 1200) + '\n');
  })();
}
