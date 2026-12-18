// @name 西瓜短剧
// @version 1.0.4
// @author omnibox-spider
// @description https://xiguaai.net/ 西瓜短剧采集源：首页/分类（AI短剧分类+最近上新/精选推荐/榜单）/搜索/详情/播放；走站内 JSON API（/api/videos...、/api/search），播放 POST /api/videos/{id}/episodes/{ep}/playback 取 m3u8 直链（parse=0）；v1.0.1 封面 AES-128-CBC 解密后内联 data URI（pic.hfdqcn.cn 是密文图）；v1.0.2 播放改走脚本内本地 HLS 代理（宿主播放器带端口 Origin 会被站点 EdgeOne WAF 567 拦截，代理出站不带 Origin/Referer）；v1.0.3 XIGUAAI_PROXY_PORT=0 用系统随机空闲端口（XIGUAAI_PROXY_HOST=127.0.0.1 可仅本机回环）；v1.0.4 XIGUAAI_PROXY 默认自动：宿主页 host 不带端口（80/443）时直链、带端口才起代理。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/西瓜短剧.js
//
// 环境变量（全部可选）：
//   XIGUAAI_HOST       站点根，默认 https://xiguaai.net
//   XIGUAAI_UA         User-Agent
//   XIGUAAI_TIMEOUT    单请求超时毫秒，默认 20000
//   XIGUAAI_CACHE_TTL  页面/接口缓存秒数，默认 300（0 关闭）
//   XIGUAAI_COOKIE     Cookie（可选）
//   XIGUAAI_DEBUG      1 打印详细抓取日志
//   XIGUAAI_COVER_INLINE     0 关闭封面解密内联（默认开，仅处理 hfdqcn/aluxvl 图床封面）
//   XIGUAAI_INLINE_IMG_MAX   单图解密后上限字节，默认 2097152（2MB），超出回退原 URL
//   XIGUAAI_INLINE_BUDGET    单次响应内联总预算（二进制字节），默认 12582912（12MB）
//   XIGUAAI_INLINE_CONC      封面抓取并发，默认 4
//   XIGUAAI_INLINE_TIMEOUT   单图超时毫秒，默认 8000
//   XIGUAAI_INLINE_DEADLINE  内联总 deadline 毫秒，默认 12000
//   XIGUAAI_PROXY            0 关闭本地 HLS 代理；1 强制开启；留空=自动（宿主 host 头带端口才起代理，80/443 无端口走直链）
//   XIGUAAI_PROXY_PORT       本地代理端口，默认 10009；0 = 系统分配随机空闲端口（占用时也会自动换随机端口）
//   XIGUAAI_PROXY_HOST       本地代理监听地址，默认 0.0.0.0
//   XIGUAAI_PROXY_BASE       覆盖返回给播放器的代理根（默认取宿主 host 头的主机名 + 代理端口）
//
// 站点事实（2026-12-18 实测 xiguaai.net）：
//   - 首页 /：SSR，三个 .hg-card-grid（精选推荐 / 最近上新 / 剧集更新）+ 排行榜 = 30 张 .hg-drama-card；
//     轮播数据在 <script type="application/json" data-hero-slides>[...]</script>
//   - 分类/页面路由：
//       /ai-duanju/（AI成人短剧）、/ai-manju/（AI成人漫剧）、/ai-mogai/（AI魔改）、/ai-xiguayuanchuang/（西瓜原创）
//       /newest、/recommend、/ranks/hot|recommend|potential、/tag/{slug}/page/{n}/、/search/{kw}/{n}/
//       分页属性 data-pages="N"（推荐/上新/搜索/分类页均有）
//   - JSON API：
//       GET /api/videos/category/{slug}?sort=latest|hot|score|collect&page=N&size=20
//       GET /api/videos?sort=new|hot|score|collect&page=N&size=20   （= /newest 路由）
//       GET /api/search?q={kw}&page=N&size=20
//       GET /api/videos/{id}   详情（episodes:[{ep_num,title,duration,status}]、tags、breadcrumb、is_finished…）
//       POST /api/videos/{id}/episodes/{ep}/playback  Body {}（匿名可用）
//            → data.streams.main / hevc / preview（m3u8，AES-128）；data.cdn / timestamp
//       （旧的 POST /api/videos/{id}/playback 返回 status 0「播放参数无效」，不能用）
//   - 卡片：div.hg-drama-card（img[data-src] 才是真封面，src 是 placeholder）；
//           榜单页为 div.hg-rank-item（.hg-rank-num / .hg-rank-item__title / img[data-src]）
//   - 封面图 pic.hfdqcn.cn：AES-128-CBC 密文图（站点 crypto-image.js 自己解密后转 data URI；
//     key=f5d965df75336270 iv=97b60394abc2fbe1，同 haijiao3 主题），宿主当普通图片加载只能拿到密文 →
//     不显示封面。脚本里取字节解密后 data URI 内联；原图（PNG 可达 2~5MB）解密后过大时改用
//     new2.hfdqcn.cn 的 `<path>.webp` 变体（站点 CryptoImageRules.webpUrl 规则，约 170~550KB）取较小者。
//   - 播放链：m3u8（yd-vobv-hls.bustvg.cn）→ 分片/密钥在 tp*.hfdqcn.cn，全部带 auth_key（约 3 分钟过期，
//     过期 403）；m3u8 本身 ACAO=*、无 Referer 要求，parse=0 直用。play 内带一次 m3u8 探活日志（probe=）。
//   - v1.0.2：EdgeOne 安全策略对该 CDN 的 **带端口 Origin/Referer** 一律回 HTTP 567 拦截
//     （站点页面 http://<host>:<port> 里的 hls.js/XHR 恰好带 `Origin: http://<host>:<port>` → 一直转）。
//     脚本内起本地 http 代理（/xg/{id}/{ep}/{variant}/index.m3u8、key/N、init/N、res/N、seg/N.ts），
//     出站请求不带 Origin/Referer（带 Referer 会 403 的源站同样安全），宿主播放器只访问代理。
// stdout 纪律：宿主从 stdout 读 handler 的 JSON 响应，脚本顶部先装守卫，
//   日志只走 stderr / OmniBox.log（否则宿主报 json: cannot unmarshal string）。

'use strict';

/* ---------------------------- stdout 守卫（必须在所有 require 之前） ---------------------------- */
(function () {
  try {
    if (process.stdout.__xgGuard) return;
    process.stdout.__xgGuard = true;
    const origOut = process.stdout.write.bind(process.stdout);
    const origErr = process.stderr.write.bind(process.stderr);
    const LOG_FIELDS = { level: 1, message: 1, msg: 1, time: 1, timestamp: 1, ts: 1, logger: 1, caller: 1, error: 1, stack: 1, data: 1, args: 1 };
    const isLogEnv = (v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
      const keys = Object.keys(v);
      if (!keys.length) return false;
      if (!('level' in v) && !('message' in v) && !('msg' in v)) return false;
      return keys.every((k) => !!LOG_FIELDS[k]);
    };
    const verdict = (text) => {
      const t = String(text == null ? '' : text).trim();
      if (!t) return 'log';
      let v;
      try { v = JSON.parse(t); } catch (e) {
        return (t.charAt(0) === '{' || t.charAt(0) === '[') ? 'partial' : 'log';
      }
      if (v === null || typeof v !== 'object') return 'log';
      if (isLogEnv(v)) return 'log';
      return 'response';
    };
    let pending = '';
    process.stdout.write = function (chunk, enc, cb) {
      const text = String(chunk == null ? '' : chunk);
      if (pending) {
        pending += text;
        if (verdict(pending) === 'partial') return origOut(chunk, enc, cb);
        pending = '';
        return origOut(chunk, enc, cb);
      }
      const v = verdict(text);
      if (v === 'response') return origOut(chunk, enc, cb);
      if (v === 'partial') { pending = text; return origOut(chunk, enc, cb); }
      try { return origErr(chunk, enc, cb); } catch (e) { return true; }
    };
    try {
      const fs = require('fs');
      if (!fs.__xgGuard) {
        fs.__xgGuard = true;
        const owSync = fs.writeSync;
        const ow = fs.write;
        const isLogChunk = (d) => verdict(d) === 'log';
        fs.writeSync = function (fd) {
          const args = Array.prototype.slice.call(arguments);
          if (fd === 1 && args.length > 1 && isLogChunk(args[1])) args[0] = 2;
          return owSync.apply(fs, args);
        };
        fs.write = function (fd) {
          const args = Array.prototype.slice.call(arguments);
          if (fd === 1 && args.length > 1 && isLogChunk(args[1])) args[0] = 2;
          return ow.apply(fs, args);
        };
      }
    } catch (e) {}
  } catch (e) {}
})();

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) {
  OmniBox = {
    log() {},
    getCache() { return null; },
    setCache() { return Promise.resolve(); },
    deleteCache() { return Promise.resolve(); },
  };
}
let runner = null;
try { runner = require('spider_runner'); } catch (_) { runner = null; }

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const crypto = require('crypto');
const os = require('os');

// ---------- 环境变量 ----------
function envStr(name, alt) {
  const a = process.env[name];
  if (a != null && String(a).trim() !== '') return String(a).trim();
  if (alt) {
    for (const k of [].concat(alt)) {
      const b = process.env[k];
      if (b != null && String(b).trim() !== '') return String(b).trim();
    }
  }
  return '';
}
function normalizeHost(v) {
  let s = String(v || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s.replace(/\/+$/, '');
}

const SCRIPT_VERSION = '1.0.4';
const PREFIX = '[西瓜短剧]';
const HOST = normalizeHost(envStr('XIGUAAI_HOST', ['XG_HOST', 'SITE_API'])) || 'https://xiguaai.net';
const UA = envStr('XIGUAAI_UA', 'SITE_UA') || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(3000, Number(envStr('XIGUAAI_TIMEOUT', 'SITE_TIMEOUT') || 20000) || 20000);
const CACHE_TTL = (() => {
  const raw = envStr('XIGUAAI_CACHE_TTL', 'SITE_CACHE_TTL');
  if (raw === '') return 300;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 300;
})();
const COOKIE = envStr('XIGUAAI_COOKIE', 'SITE_COOKIE');
const DEBUG = envStr('XIGUAAI_DEBUG', 'SITE_DEBUG') === '1';
const FLAG = 'xigua';
const PAGE_SIZE = 20;
const HOME_TTL = CACHE_TTL;
const CATEGORY_TTL = Math.max(0, Math.round(CACHE_TTL * 0.8));
const SEARCH_TTL = Math.max(0, Math.round(CACHE_TTL * 0.8));
const DETAIL_TTL = Math.max(0, Math.min(CACHE_TTL, 120));
const CACHE_PREFIX = 'xigua:v1:';

// ---------- 封面解密内联参数 ----------
const COVER_INLINE = envStr('XIGUAAI_COVER_INLINE') !== '0';
const INLINE_IMG_MAX = Math.max(32 * 1024, Number(envStr('XIGUAAI_INLINE_IMG_MAX') || 2 * 1024 * 1024) || 2 * 1024 * 1024);
const INLINE_BUDGET = Math.max(0, Number(envStr('XIGUAAI_INLINE_BUDGET') || 12 * 1024 * 1024) || 12 * 1024 * 1024);
const INLINE_CONC = Math.max(1, Math.min(8, Number(envStr('XIGUAAI_INLINE_CONC') || 4) || 4));
const INLINE_TIMEOUT = Math.max(2000, Number(envStr('XIGUAAI_INLINE_TIMEOUT') || 8000) || 8000);
const INLINE_DEADLINE = Math.max(1000, Number(envStr('XIGUAAI_INLINE_DEADLINE') || 12000) || 12000);
const COVER_AES_KEY = envStr('XIGUAAI_IMG_KEY') || 'f5d965df75336270';
const COVER_AES_IV = envStr('XIGUAAI_IMG_IV') || '97b60394abc2fbe1';
const WEBP_SWITCH_SIZE = 600 * 1024; // 原图解密后超过此大小才去试 .webp 变体
const WEBP_BASE = 'https://new2.hfdqcn.cn';
const WEBP_HOSTS = ['pic.hfdqcn.cn', 'new.hfdqcn.cn', 'image.hfdqcn.cn', 'pic.aluxvl.cn', 'xiguaai.net'];

// ---------- 分类 / 筛选 ----------
const AI_CATS = [
  { slug: 'ai-duanju', name: 'AI成人短剧' },
  { slug: 'ai-manju', name: 'AI成人漫剧' },
  { slug: 'ai-mogai', name: 'AI魔改' },
  { slug: 'ai-xiguayuanchuang', name: '西瓜原创' },
];
const RANK_KEYS = { hot: '热播榜', recommend: '推荐榜', potential: '潜力榜' };
const CLASSES = [
  { type_id: 'home', type_name: '首页推荐' },
].concat(
  AI_CATS.map((c) => ({ type_id: c.slug, type_name: c.name })),
  [
    { type_id: 'newest', type_name: '最近上新' },
    { type_id: 'recommend', type_name: '精选推荐' },
  ],
  Object.keys(RANK_KEYS).map((k) => ({ type_id: 'ranks-' + k, type_name: RANK_KEYS[k] }))
);
const SORT_OPTIONS = [
  { name: '最新', value: 'latest' },
  { name: '最热', value: 'hot' },
  { name: '评分', value: 'score' },
  { name: '收藏', value: 'collect' },
];
const FILTERS = (() => {
  const f = {};
  for (const c of AI_CATS) {
    f[c.slug] = [{
      key: 'sort',
      name: '排序',
      init: 'latest',
      value: SORT_OPTIONS.map((o) => ({ name: o.name, value: o.value })),
    }];
  }
  return f;
})();

// ---------- 日志（OmniBox.log + stderr 双写，禁止 stdout） ----------
async function log(level, message) {
  const line = `${PREFIX} ${message}`;
  try { process.stderr.write(`[${level}] ${line}\n`); } catch (_) {}
  if (OmniBox && typeof OmniBox.log === 'function') {
    try { Promise.resolve(OmniBox.log(level, line)).catch(() => {}); } catch (_) {}
  }
}

// ---------- 小工具 ----------
function str(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}
function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const k of keys) {
    if (obj[k] != null && obj[k] !== '') return obj[k];
  }
  return undefined;
}
function decodeHTML(s) {
  return String(s == null ? '' : s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&amp;/gi, '&');
}
function cleanText(s) {
  return decodeHTML(String(s == null ? '' : s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function md5(s) {
  return crypto.createHash('md5').update(String(s)).digest('hex');
}
function absUrl(u, base) {
  let s = decodeHTML(String(u == null ? '' : u)).trim();
  if (!s) return '';
  if (/^data:/i.test(s)) return s;
  if (s.startsWith('//')) return 'https:' + s;
  if (/^https?:\/\//i.test(s)) return s;
  try { return new URL(s, base || HOST).href; } catch (_) { return ''; }
}
function toPage(params) {
  const p = parseInt((params && (params.page || params.pg)) || '1', 10);
  return Number.isFinite(p) && p > 0 ? p : 1;
}

// ---------- 缓存 ----------
async function cacheGet(key) {
  try {
    if (typeof OmniBox.getCache === 'function') {
      const v = await OmniBox.getCache(key);
      if (v != null && String(v).length) return String(v);
    }
  } catch (_) {}
  return '';
}
async function cacheSet(key, value, ttl) {
  try {
    if (ttl > 0 && typeof OmniBox.setCache === 'function') await OmniBox.setCache(key, value, ttl);
  } catch (_) {}
}

// ---------- 网络层 ----------
function readBodyOf(res) {
  if (res == null) return '';
  if (typeof res === 'string') return res;
  if (Buffer.isBuffer(res)) return res.toString('utf8');
  if (typeof res.body === 'string') return res.body;
  if (Buffer.isBuffer(res.body)) return res.body.toString('utf8');
  if (res.body != null && typeof res.body === 'object') {
    try { return JSON.stringify(res.body); } catch (_) { return ''; }
  }
  if (typeof res.data === 'string') return res.data;
  if (res.data != null && typeof res.data === 'object') {
    try { return JSON.stringify(res.data); } catch (_) { return ''; }
  }
  if (typeof res.content === 'string') return res.content;
  if (typeof res.text === 'string') return res.text;
  return '';
}

function httpRequest(urlStr, opts, depth) {
  opts = opts || {};
  depth = depth || 0;
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const body = opts.body == null ? '' : (Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(String(opts.body)));
    const headers = Object.assign({
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': `${HOST}/`,
    }, opts.headers || {});
    if (COOKIE && headers['Cookie'] == null) headers['Cookie'] = COOKIE;
    if (body.length && headers['Content-Length'] == null) headers['Content-Length'] = body.length;
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: opts.method || 'GET',
      headers,
      timeout: opts.timeout || TIMEOUT,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && depth < 5) {
        res.resume();
        const next = new URL(res.headers.location, u.href).href;
        const nextOpts = Object.assign({}, opts);
        if (res.statusCode === 303 || ((res.statusCode === 301 || res.statusCode === 302) && (opts.method || 'GET').toUpperCase() === 'POST')) {
          nextOpts.method = 'GET';
          delete nextOpts.body;
        }
        delete nextOpts.headers;
        return httpRequest(next, nextOpts, depth + 1).then(resolve).catch(reject);
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        try {
          if (/gzip/.test(enc)) buf = zlib.gunzipSync(buf);
          else if (/deflate/.test(enc)) buf = zlib.inflateSync(buf);
          else if (/br/.test(enc)) buf = zlib.brotliDecompressSync(buf);
        } catch (_) {}
        resolve({ statusCode: res.statusCode || 0, headers: res.headers || {}, body: buf.toString('utf8') });
      });
    });
    req.on('error', (e) => reject(e));
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} reject(new Error('timeout')); });
    if (body.length) req.write(body);
    req.end();
  });
}

async function sdkRequest(urlStr, opts, depth) {
  opts = opts || {};
  depth = depth || 0;
  if (!OmniBox || typeof OmniBox.request !== 'function') throw new Error('OmniBox.request 不可用');
  const reqOpts = {
    method: opts.method || 'GET',
    headers: opts.headers || {},
    timeout: opts.timeout || TIMEOUT,
  };
  if (opts.body != null) reqOpts.body = opts.body;
  const res = await OmniBox.request(urlStr, reqOpts);
  const status = Number((res && (res.statusCode != null ? res.statusCode : res.status)) || 0);
  if (status >= 300 && status < 400 && depth < 5) {
    const hdrs = (res && res.headers) || {};
    const loc = hdrs.location || hdrs.Location || (res && res.location) || '';
    if (loc) {
      const next = /^https?:\/\//i.test(loc) ? loc : new URL(loc, urlStr).href;
      if (next && next !== urlStr) return sdkRequest(next, opts, depth + 1);
    }
  }
  return { statusCode: status, headers: (res && res.headers) || {}, body: readBodyOf(res) };
}

async function getText(urlStr, opts) {
  opts = opts || {};
  const headers = Object.assign({
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  }, opts.headers || {});
  if (COOKIE) headers['Cookie'] = COOKIE;
  const o = Object.assign({}, opts, { headers });
  const channels = [{ name: 'native', fn: () => httpRequest(urlStr, o) }];
  if (OmniBox && typeof OmniBox.request === 'function') {
    channels.push({ name: 'sdk', fn: () => sdkRequest(urlStr, o) });
  }
  let best = null, lastErr = null;
  for (const ch of channels) {
    try {
      const r = await ch.fn();
      if (!r) continue;
      r._via = ch.name;
      if (r.statusCode >= 200 && r.statusCode < 400) return r;
      if (!best) best = r;
    } catch (e) { lastErr = e; }
  }
  if (best) return best;
  throw lastErr || new Error(`请求失败: ${urlStr}`);
}

async function fetchText(pathOrUrl, ttl) {
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : HOST + (String(pathOrUrl).startsWith('/') ? '' : '/') + pathOrUrl;
  const key = CACHE_PREFIX + md5(url);
  if (ttl > 0) {
    const c = await cacheGet(key);
    if (c) return { statusCode: 200, headers: {}, body: c, url, _cached: true };
  }
  const res = await getText(url, { headers: { Referer: HOST + '/' } });
  if (ttl > 0 && res.statusCode === 200 && res.body) await cacheSet(key, res.body, ttl);
  if (DEBUG) await log('info', `[fetch] ${url} status=${res.statusCode} len=${(res.body || '').length} via=${res._via || '-'}`);
  return Object.assign({ url }, res);
}

// ---------- JSON API 封装 ----------
async function apiGet(path, ttl) {
  try {
    const r = await fetchText(path, ttl);
    let j = null;
    try { j = JSON.parse(r.body); } catch (_) {}
    if (!j || typeof j !== 'object') {
      return { ok: false, statusCode: r.statusCode, json: null, data: null, msg: '非 JSON 响应' };
    }
    return {
      ok: Number(j.status) === 1,
      statusCode: r.statusCode,
      json: j,
      data: (j.data && typeof j.data === 'object') ? j.data : null,
      msg: String(j.msg || ''),
    };
  } catch (e) {
    return { ok: false, statusCode: 0, json: null, data: null, msg: (e && e.message) || String(e) };
  }
}

async function apiPost(path, dataObj) {
  const url = /^https?:\/\//i.test(path) ? path : HOST + path;
  const body = JSON.stringify(dataObj || {});
  const headers = {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    'Origin': HOST,
    'Referer': `${HOST}/`,
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (COOKIE) headers['Cookie'] = COOKIE;
  const channels = [{ name: 'native', fn: () => httpRequest(url, { method: 'POST', body, headers }) }];
  if (OmniBox && typeof OmniBox.request === 'function') {
    channels.push({ name: 'sdk', fn: () => sdkRequest(url, { method: 'POST', body, headers }) });
  }
  let lastErr = null;
  for (const ch of channels) {
    try {
      const r = await ch.fn();
      if (!r || !r.body) { lastErr = new Error(`HTTP ${r && r.statusCode}`); continue; }
      let j = null;
      try { j = JSON.parse(r.body); } catch (_) {}
      if (!j) { lastErr = new Error('非 JSON 响应'); continue; }
      if (Number(j.status) === 1) {
        return { ok: true, json: j, data: (j.data && typeof j.data === 'object') ? j.data : {}, statusCode: r.statusCode, msg: '', via: ch.name };
      }
      lastErr = new Error(String(j.msg || ('status=' + j.status)));
      if (DEBUG) await log('info', `[post] ${url} via=${ch.name} status=${j.status} msg=${j.msg || ''}`);
    } catch (e) {
      lastErr = e;
    }
  }
  return { ok: false, msg: (lastErr && lastErr.message) || '请求失败' };
}

// ---------- 封面解密内联 ----------
// pic.hfdqcn.cn 的封面是 AES-128-CBC 密文图（站点 crypto-image.js 自己解密后转 data URI，key/iv 同 haijiao3 主题），
// 宿主把原 URL 当图片加载只能拿到密文 → 不显示封面。这里取字节 → 嗅探明文/AES 解密 → data URI 内联；
// 明文图保持原 URL；原图解密后过大（PNG 可达 2~5MB）时再试 new2.hfdqcn.cn 的 `<path>.webp` 变体（站点
// CryptoImageRules.webpUrl 规则）取较小者。失败/超预算一律回退原 URL，不阻塞列表。
function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}

function isEncCover(url) {
  let u;
  try { u = new URL(url); } catch (_) { return false; }
  const host = u.hostname.toLowerCase();
  if (/\.hfdqcn\.cn$|\.aluxvl\.cn$/i.test(host)) return true;
  return /\/upload_01\//i.test(u.pathname) || /\/upload\/upload\//i.test(u.pathname);
}

function webpVariant(url) {
  let u;
  try { u = new URL(url); } catch (_) { return ''; }
  const host = u.hostname.toLowerCase();
  if (WEBP_HOSTS.indexOf(host) < 0) return '';
  if (!/\.(jpe?g|png|bmp)$/i.test(u.pathname)) return '';
  if (u.pathname.indexOf('/static/') === 0) return '';
  if (host === 'xiguaai.net' && u.pathname.indexOf('/upload/') === 0) return '';
  return WEBP_BASE + u.pathname + '.webp';
}

function fetchBinary(urlStr, referer, timeout, redirectCount) {
  redirectCount = redirectCount || 0;
  return new Promise((resolve) => {
    if (redirectCount > 4) return resolve(null);
    let u;
    try { u = new URL(urlStr); } catch (_) { return resolve(null); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    let req;
    try {
      req = client.request({
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: u.pathname + u.search,
        method: 'GET',
        headers: {
          'User-Agent': UA,
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          'Accept-Encoding': 'gzip, deflate',
          'Referer': referer || (HOST + '/'),
        },
        timeout: timeout || INLINE_TIMEOUT,
      }, (res) => {
        if ([301, 302, 303, 307, 308].indexOf(res.statusCode) >= 0 && res.headers.location) {
          res.resume();
          let next = '';
          try { next = new URL(res.headers.location, u.href).href; } catch (_) {}
          if (next) fetchBinary(next, referer, timeout, redirectCount + 1).then(fin); else fin(null);
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let raw = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          try {
            if (/gzip/.test(enc)) raw = zlib.gunzipSync(raw);
            else if (/deflate/.test(enc)) raw = zlib.inflateSync(raw);
            else if (/br/.test(enc)) raw = zlib.brotliDecompressSync(raw);
          } catch (_) {}
          fin({ statusCode: res.statusCode || 0, body: raw, contentType: String(res.headers['content-type'] || '') });
        });
      });
      req.on('error', () => fin(null));
      req.on('timeout', () => { try { req.destroy(); } catch (_) {} fin(null); });
      req.end();
    } catch (_) { fin(null); }
  });
}

// 密文 → 明文图片（AES-128-CBC；站点 worker 用 NoPadding+手动剥 pad，这里按 PKCS7 剥后嗅探）
function decodeCover(buf) {
  if (!buf || !buf.length) return null;
  const m0 = sniffImage(buf);
  if (m0) return { buf, mime: m0 };
  try {
    const key = Buffer.from(COVER_AES_KEY, 'utf8');
    const iv = Buffer.from(COVER_AES_IV, 'utf8');
    if (key.length !== 16 && key.length !== 24 && key.length !== 32) return null;
    const d = crypto.createDecipheriv('aes-' + (key.length * 8) + '-cbc', key, iv);
    d.setAutoPadding(false);
    let out = Buffer.concat([d.update(buf), d.final()]);
    const pad = out[out.length - 1];
    if (pad >= 1 && pad <= 16 && pad <= out.length) {
      let ok = true;
      for (let i = out.length - pad; i < out.length; i++) { if (out[i] !== pad) { ok = false; break; } }
      if (ok) out = out.slice(0, out.length - pad);
    }
    const m1 = sniffImage(out);
    if (m1) return { buf: out, mime: m1 };
  } catch (_) {}
  return null;
}

const coverCache = new Map();

async function resolveCover(url, host) {
  const raw = String(url || '').trim();
  if (!raw || !/^https?:\/\//i.test(raw)) return raw;
  if (!isEncCover(raw)) return raw;
  if (coverCache.has(raw)) return coverCache.get(raw);
  let out = raw;
  let cacheable = false;
  try {
    const ref = (String(host || '').replace(/\/+$/, '') || HOST) + '/';
    const r = await fetchBinary(raw, ref, INLINE_TIMEOUT);
    let best = null;
    if (r && r.statusCode === 200 && r.body && r.body.length) {
      if (sniffImage(r.body)) {
        // 明文图：宿主自己能加载，保持 URL（省包体）
        coverCache.set(raw, raw);
        return raw;
      }
      best = decodeCover(r.body);
    }
    if (!best || best.buf.length > WEBP_SWITCH_SIZE) {
      const wu = webpVariant(raw);
      if (wu) {
        const wr = await fetchBinary(wu, ref, INLINE_TIMEOUT);
        if (wr && wr.statusCode === 200 && wr.body && wr.body.length) {
          const w = decodeCover(wr.body);
          if (w && (!best || w.buf.length < best.buf.length)) best = w;
        }
      }
    }
    if (best && best.buf.length > 200 && best.buf.length <= INLINE_IMG_MAX) {
      out = 'data:' + best.mime + ';base64,' + best.buf.toString('base64');
      cacheable = true;
    }
  } catch (_) {}
  if (cacheable) {
    coverCache.set(raw, out);
    if (coverCache.size > 80) { try { coverCache.delete(coverCache.keys().next().value); } catch (_) {} }
  }
  return out;
}

async function resolveCovers(list, host, key) {
  key = key || 'vod_pic';
  if (!Array.isArray(list) || !list.length) return list;
  if (!COVER_INLINE) return list;
  const idx = [];
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (it && typeof it[key] === 'string' && isEncCover(it[key])) idx.push(i);
  }
  if (!idx.length) return list;
  let budget = INLINE_BUDGET;
  let cursor = 0;
  let inlined = 0;
  let failed = 0;
  const deadline = Date.now() + INLINE_DEADLINE;
  const stop = () => budget <= 0 || Date.now() > deadline || (inlined === 0 && failed >= 4);
  const worker = async () => {
    while (cursor < idx.length && !stop()) {
      const it = list[idx[cursor++]];
      const before = it[key];
      const out = await resolveCover(before, host);
      if (/^data:/i.test(out)) {
        const cost = Math.ceil(out.length * 0.75);
        if (cost <= budget) { budget -= cost; it[key] = out; inlined++; }
        else failed++;
      } else if (out !== before) {
        it[key] = out;
      }
    }
  };
  try { await Promise.all(Array.from({ length: Math.min(INLINE_CONC, idx.length) }, () => worker())); } catch (_) {}
  await log('info', `covers inline=${inlined}/${idx.length} fail=${failed} used=${Math.round((INLINE_BUDGET - budget) / 1024)}KB key=${key}`);
  return list;
}

// ---------- 工具：排序 / 分类 id ----------
function pickSort(params) {
  params = params || {};
  let src = params.filters != null ? params.filters : (params.extend != null ? params.extend : (params.ext != null ? params.ext : params.filter));
  if (typeof src === 'string') { try { src = JSON.parse(src); } catch (_) { src = null; } }
  let v = '';
  if (src && typeof src === 'object') {
    let raw = src.sort != null ? src.sort : (src.order != null ? src.order : src['排序']);
    if (Array.isArray(raw)) raw = raw[0];
    v = str(raw).toLowerCase();
  }
  return SORT_OPTIONS.some((o) => o.value === v) ? v : '';
}

function normCat(raw) {
  let t = str(raw).trim();
  if (!t) return '';
  t = t.split('?')[0].split('#')[0].replace(/^\/+|\/+$/g, '');
  let m = t.match(/^ranks?\/([a-z0-9-]+)$/i);
  if (m) return 'ranks-' + m[1].toLowerCase();
  m = t.match(/^category\/([a-z0-9-]+)$/i);
  if (m) return m[1].toLowerCase();
  m = t.match(/^tag\/(.+)$/i);
  if (m) {
    let slug = m[1];
    try { slug = decodeURIComponent(slug); } catch (_) {}
    return 'tag:' + slug;
  }
  return t.toLowerCase();
}

function pickId(params) {
  params = params || {};
  let raw = pick(params, ['videoId', 'video_id', 'vod_id', 'vodId', 'id', 'ids']);
  if (Array.isArray(raw)) raw = raw[0];
  if (raw && typeof raw === 'object') raw = raw.id || raw.videoId || raw.vod_id || '';
  let s = str(raw).trim();
  if (!s) return '';
  let m = s.match(/^xg[_:\-$](\d+)/i) || s.match(/^(\d+)[_:\-$]\d+$/);
  if (m) return m[1];
  m = s.match(/(\d+)/);
  return m ? m[1] : '';
}

// ---------- HTML 解析 ----------
function blockStarts(s, clsToken) {
  const starts = [];
  const re = /<div\b[^>]*>/g;
  let m;
  while ((m = re.exec(s))) {
    const cm = m[0].match(/\bclass="([^"]*)"/);
    if (!cm) continue;
    const tokens = cm[1].split(/\s+/);
    if (tokens.indexOf(clsToken) >= 0) starts.push(m.index);
  }
  return starts;
}

function pickImgIn(tag, base) {
  if (!tag) return '';
  const ds = (tag.match(/\bdata-src="([^"]+)"/i) || [])[1]
    || (tag.match(/\bdata-original="([^"]+)"/i) || [])[1]
    || (tag.match(/\bsrc="([^"]+)"/i) || [])[1] || '';
  if (!ds || /placeholder|loading|\.svg|logo\.png|data:image/i.test(ds)) return '';
  return absUrl(ds, base);
}

function parseCardBlock(block, base) {
  if (!block) return null;
  if (/data-track-item-type="ad"|hg-drama-card--ad/i.test(block)) return null;
  const idM = block.match(/data-track-item-id="(\d+)"/) || block.match(/\/detail\/(\d+)\//);
  if (!idM) return null;
  const id = idM[1];
  let pic = '';
  const imgM = block.match(/<img\b[^>]*>/i);
  if (imgM) pic = pickImgIn(imgM[0], base);
  let name = '';
  const h3 = block.match(/class="hg-drama-card__title"[^>]*>([\s\S]*?)<\/h3>/i);
  if (h3) name = cleanText(h3[1]);
  if (!name) {
    const alt = block.match(/<img\b[^>]*\balt="([^"]*)"/i);
    if (alt) name = cleanText(alt[1]);
  }
  if (!name) {
    const tn = block.match(/data-track-item-name="([^"]*)"/i);
    if (tn) name = cleanText(decodeHTML(tn[1]));
  }
  if (!name) return null;
  const epM = block.match(/class="hg-drama-card__episode"[^>]*>([\s\S]*?)<\/span>/i);
  const descM = block.match(/class="hg-drama-card__desc"[^>]*>([\s\S]*?)<\/p>/i);
  const tnM = block.match(/data-track-type-name="([^"]*)"/i);
  const tags = [];
  const tagRe = /<a\b[^>]*class="[^"]*hg-tag[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let tm;
  while ((tm = tagRe.exec(block))) {
    const t = cleanText(tm[1]);
    if (t && tags.indexOf(t) < 0) tags.push(t);
  }
  return {
    vod_id: id,
    vod_name: name,
    vod_pic: pic,
    vod_remarks: epM ? cleanText(epM[1]) : '',
    type_name: tnM ? decodeHTML(tnM[1]) : '',
    vod_tag: tags.slice(0, 8).join(','),
    vod_content: descM ? cleanText(descM[1]) : '',
  };
}

function parseCardsHtml(html, opts) {
  const s = String(html || '');
  const base = (opts && opts.host) || HOST;
  const starts = blockStarts(s, 'hg-drama-card');
  const out = [];
  const seen = new Set();
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = Math.min(s.length, i + 1 < starts.length ? starts[i + 1] : start + 4000);
    const it = parseCardBlock(s.slice(start, end), base);
    if (it && it.vod_id && !seen.has(it.vod_id)) {
      seen.add(it.vod_id);
      out.push(it);
    }
  }
  return out;
}

function parseRankHtml(html, opts) {
  const s = String(html || '');
  const base = (opts && opts.host) || HOST;
  const starts = blockStarts(s, 'hg-rank-item');
  const out = [];
  const seen = new Set();
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = Math.min(s.length, i + 1 < starts.length ? starts[i + 1] : start + 4000);
    const block = s.slice(start, end);
    const idM = block.match(/data-track-id="(\d+)"/) || block.match(/\/detail\/(\d+)\//);
    if (!idM) continue;
    const id = idM[1];
    if (seen.has(id)) continue;
    let pic = '';
    const imgM = block.match(/<img\b[^>]*>/i);
    if (imgM) pic = pickImgIn(imgM[0], base);
    let name = '';
    const h2 = block.match(/class="hg-rank-item__title"[^>]*>([\s\S]*?)<\/h2>/i);
    if (h2) name = cleanText(h2[1]);
    if (!name) {
      const tn = block.match(/data-track-title="([^"]*)"/i);
      if (tn) name = cleanText(decodeHTML(tn[1]));
    }
    if (!name) continue;
    const rankM = block.match(/hg-rank-num[^>]*>\s*(\d+)\s*</i);
    const hotM = block.match(/([\d.,]+\s*[万亿wW]?)\s*热度/);
    const descM = block.match(/class="hg-rank-item__desc"[^>]*>([\s\S]*?)<\/p>/i);
    const tnM = block.match(/data-track-type-name="([^"]*)"/i);
    const tags = [];
    const tagRe = /<a\b[^>]*class="[^"]*hg-tag[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
    let tm;
    while ((tm = tagRe.exec(block))) {
      const t = cleanText(tm[1]);
      if (t && tags.indexOf(t) < 0) tags.push(t);
    }
    const parts = [];
    if (rankM) parts.push('第' + rankM[1] + '名');
    if (hotM) parts.push(hotM[1].replace(/\s+/g, '') + '热度');
    seen.add(id);
    out.push({
      vod_id: id,
      vod_name: name,
      vod_pic: pic,
      vod_remarks: parts.join(' · '),
      type_name: tnM ? decodeHTML(tnM[1]) : '',
      vod_tag: tags.slice(0, 8).join(','),
      vod_content: descM ? cleanText(descM[1]) : '',
    });
  }
  return out;
}

function parseBanner(html, base) {
  const m = String(html || '').match(/<script[^>]*data-hero-slides[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return [];
  let arr = null;
  try { arr = JSON.parse(m[1].trim()); } catch (_) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const x of arr) {
    if (!x || x.isAd) continue;
    const title = cleanText(x.title || '');
    const cover = absUrl(x.cover || x.coverMobile || x.thumb || '', base);
    if (!title || !cover) continue;
    out.push({
      title,
      subtitle: cleanText(x.episode || ''),
      backgroundImage: cover,
      genre: cleanText(x.year || ''),
      description: cleanText(x.desc || ''),
    });
  }
  return out;
}

function parseHtmlPageCount(html) {
  const s = String(html || '');
  let m = s.match(/data-pages="(\d+)"/);
  if (m) return Number(m[1]) || 0;
  m = s.match(/max="(\d+)"[^>]*aria-label="跳转到第几页"/) || s.match(/aria-label="跳转到第几页"[^>]*max="(\d+)"/);
  if (m) return Number(m[1]) || 0;
  const pm = s.match(/<nav[^>]*class="[^"]*hg-pager[^"]*"[^>]*>([\s\S]*?)<\/nav>/i);
  if (pm) {
    let max = 0;
    const re = /hg-pager__page[^>]*>\s*(\d+)\s*</g;
    let mm;
    while ((mm = re.exec(pm[1]))) {
      const n = Number(mm[1]);
      if (n > max) max = n;
    }
    if (max) return max;
  }
  return 0;
}

// ---------- 条目映射 ----------
function vodFromApiItem(it, ctx) {
  ctx = ctx || {};
  if (!it || it.id == null) return null;
  const id = str(it.id);
  const name = cleanText(it.title || '');
  if (!name) return null;
  const pic = absUrl(it.cover || '');
  const epCount = parseInt(it.episode_count || (Array.isArray(it.episodes) ? it.episodes.length : 0) || 0, 10) || 0;
  const finished = it.is_finished === true || Number(it.is_finished) === 1 || it.is_finished === '1' || it.is_finished === 'true';
  let remarks = '';
  if (finished) remarks = '全' + epCount + '集';
  else if (epCount) remarks = '更新至' + epCount + '集';
  const tags = Array.isArray(it.tags)
    ? it.tags.map((t) => cleanText(typeof t === 'object' && t ? t.name : t)).filter(Boolean)
    : [];
  const yearM = String(it.created_at || '').match(/(\d{4})/);
  return {
    vod_id: id,
    vod_name: name,
    vod_pic: pic,
    type_id: ctx.type_id || '',
    type_name: ctx.type_name || '',
    vod_year: yearM ? yearM[1] : '',
    vod_remarks: remarks,
    vod_content: cleanText(it.description || ''),
    vod_tag: tags.join(','),
  };
}

// ---------- 详情：HTML 兜底解析 ----------
async function detailFromHtml(id) {
  let r;
  try { r = await fetchText(`/detail/${encodeURIComponent(id)}/`, DETAIL_TTL); }
  catch (e) { await log('warn', `detail html 异常 id=${id}: ${(e && e.message) || e}`); return null; }
  if (!r || r.statusCode >= 400 || !r.body) return null;
  const h = r.body;
  let title = '';
  const h1m = h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1m) title = cleanText(h1m[1]);
  if (!title) {
    const og = h.match(/<meta[^>]*property="og:title"[^>]*content="([^"]*)"/i);
    if (og) title = cleanText(og[1]).replace(/\s*[-–—|]\s*西瓜短剧\s*$/, '');
  }
  let pic = '';
  const pm = h.match(/class="[^"]*hg-web-detail__poster[^"]*"[^>]*>([\s\S]{0,1600}?)<\/div>/i);
  if (pm) {
    const im = pm[1].match(/<img[^>]*data-src="([^"]+)"/i) || pm[1].match(/<img[^>]*src="([^"]+)"/i);
    if (im && !/placeholder|loading/i.test(im[1])) pic = absUrl(im[1]);
  }
  if (!pic) {
    const re = /<img\b[^>]*>/g;
    let m;
    while ((m = re.exec(h))) {
      const v = pickImgIn(m[0], HOST);
      if (v) { pic = v; break; }
    }
  }
  let desc = '';
  const dm = h.match(/<meta[^>]*property="og:description"[^>]*content="([^"]*)"/i) || h.match(/<meta[^>]*name="description"[^>]*content="([^"]*)"/i);
  if (dm) desc = cleanText(dm[1]);
  const tags = [];
  const tm0 = h.match(/class="hg-web-detail__tags"[^>]*>([\s\S]*?)<\/div>/i);
  if (tm0) {
    const re = /<a\b[^>]*class="[^"]*hg-tag[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(tm0[1]))) {
      const t = cleanText(m[1]);
      if (t && tags.indexOf(t) < 0) tags.push(t);
    }
  }
  const eps = [];
  const seenEp = new Set();
  const reE = /data-ep-id="(\d+)"/g;
  let me;
  while ((me = reE.exec(h))) {
    const n = parseInt(me[1], 10);
    if (n > 0 && !seenEp.has(n)) { seenEp.add(n); eps.push(n); }
  }
  const finished = /全\s*\d+\s*集\s*·?\s*已完结|完结/.test(h.slice(Math.max(0, h.indexOf('hg-web-detail__meta')), h.indexOf('hg-web-detail__meta') + 600));
  return {
    id: String(id),
    title,
    cover: pic,
    description: desc,
    tags,
    episodes: eps.map((n) => ({ ep_num: n, title: '第' + n + '集' })),
    episode_count: eps.length,
    is_finished: finished,
  };
}

function normalizeEpisodes(info) {
  const nums = [];
  if (info && Array.isArray(info.episodes)) {
    for (const e of info.episodes) {
      if (!e) continue;
      const n = parseInt(e.ep_num != null ? e.ep_num : (e.ep != null ? e.ep : (e.num != null ? e.num : e.episode)), 10);
      if (Number.isFinite(n) && n > 0) nums.push(n);
    }
  }
  if (!nums.length) {
    const cnt = Math.max(1, parseInt((info && (info.episode_count || info.total_episodes)) || 1, 10) || 1);
    for (let i = 1; i <= cnt; i++) nums.push(i);
  }
  const uniq = Array.from(new Set(nums));
  uniq.sort((a, b) => a - b);
  return uniq;
}

function detailRemarks(info, epCount) {
  const finished = !!(info && (info.is_finished === true || Number(info.is_finished) === 1 || info.is_finished === '1' || info.is_finished === 'true'));
  const total = parseInt((info && (info.total_episodes || info.episode_count)) || 0, 10) || epCount || 0;
  if (finished) return '全' + (total || epCount) + '集';
  return epCount ? '更新至' + epCount + '集' : '';
}

// ---------- 播放 ----------
function decodePlayId(playId, params) {
  let s = str(playId).trim();
  if (!s) return null;
  let m = s.match(/^xg[_:\-$](\d+)[_:\-$](\d+)$/i);
  if (m) return { id: m[1], ep: parseInt(m[2], 10) || 1 };
  m = s.match(/^(\d+)[_:\-$](\d+)$/);
  if (m) return { id: m[1], ep: parseInt(m[2], 10) || 1 };
  m = s.match(/^(\d+)$/);
  if (m) {
    let ep = 1;
    const pe = parseInt(str(pick(params || {}, ['ep', 'episode', 'epNum', 'ep_num'])), 10);
    if (Number.isFinite(pe) && pe > 0) ep = pe;
    return { id: m[1], ep };
  }
  const nums = s.match(/\d+/g);
  if (nums && nums.length >= 2) return { id: nums[0], ep: parseInt(nums[1], 10) || 1 };
  if (nums && nums.length === 1) return { id: nums[0], ep: 1 };
  return null;
}

async function fetchPlayback(id, ep) {
  const path = `/api/videos/${encodeURIComponent(id)}/episodes/${encodeURIComponent(ep)}/playback`;
  const r = await apiPost(path, {});
  if (!r.ok) return { ok: false, msg: r.msg || 'playback 失败' };
  const d = r.data || {};
  const streams = (d.streams && typeof d.streams === 'object') ? d.streams : {};
  return {
    ok: true,
    main: typeof streams.main === 'string' ? streams.main.trim() : '',
    hevc: typeof streams.hevc === 'string' ? streams.hevc.trim() : '',
    preview: typeof streams.preview === 'string' ? streams.preview.trim() : '',
    timestamp: Number(d.timestamp || 0),
    ep_num: d.ep_num,
    id: d.id,
    cdn: d.cdn || {},
    raw: d,
  };
}

// ---------- 本地 HLS 代理 ----------
// 宿主播放器页跑在 http://<host>:<port> 时，hls.js/XHR 会带 `Origin: http://<host>:<port>`；
// 站点 CDN（EdgeOne 安全策略）对「带端口的 Origin/Referer」一律回 HTTP 567 拦截 → 播放器一直转。
// 脚本进程内起一个本机 http 服务：播放器只请求 http://<host>:<proxyPort>/xg/...，
// 再由脚本用不带 Origin/Referer 的干净请求去源站取 m3u8/key/ts。XIGUAAI_PROXY=0 可关。
const PROXY_SETTING = envStr('XIGUAAI_PROXY', 'XG_PROXY'); // '' 自动 | '0' 关 | '1' 开
const PROXY_PORT = (() => {
  const raw = envStr('XIGUAAI_PROXY_PORT');
  if (raw === '') return 10009;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 65535 ? Math.floor(n) : 10009;
})();
const PROXY_HOST = envStr('XIGUAAI_PROXY_HOST') || '0.0.0.0';
const PROXY_BASE_ENV = normalizeHost(envStr('XIGUAAI_PROXY_BASE'));
const PROXY_MAX_FLOWS = 32;
const PROXY_VARIANTS = { m: 'main', h: 'hevc', p: 'preview' };

let _proxyServer = null;
let _proxyPort = 0;
let _proxyStarting = null;
const _flows = new Map();

function detectLanIp() {
  try {
    const ifs = os.networkInterfaces();
    for (const name of Object.keys(ifs)) {
      for (const a of ifs[name] || []) {
        if (a && a.family === 'IPv4' && !a.internal && !/^169\.254\./.test(a.address)) return a.address;
      }
    }
  } catch (_) {}
  return '127.0.0.1';
}

// 取宿主 web 页面的主机名（不能直接用宿主的 web 端口，只换端口）
function proxyBaseFor(context) {
  if (PROXY_BASE_ENV) return PROXY_BASE_ENV;
  let hostname = '';
  const raw = str((context && context.headers && (context.headers.host || context.headers.Host)) || (context && context.baseURL) || '');
  if (raw) {
    try { hostname = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`).hostname; } catch (_) { hostname = ''; }
  }
  if (!hostname) hostname = detectLanIp();
  return `http://${hostname}:${_proxyPort}`;
}

// 是否需要本地代理：宿主页带端口（Origin/Referer 会带 :port → 被 EdgeOne 567）才需要；
// 宿主页在 80/443（无端口 Origin）时可直接用源站直链。拿不到 host 信息时保守走代理。
function wantProxy(context) {
  if (PROXY_SETTING === '0') return false;
  if (PROXY_SETTING === '1') return true;
  const raw = str((context && context.headers && (context.headers.host || context.headers.Host)) || (context && context.baseURL) || '');
  if (!raw) return true;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
    const port = u.port || '';
    return !!port && port !== '80' && port !== '443';
  } catch (_) {
    return true;
  }
}

// 干净出站请求（不带 Origin/Referer，Buffer 原样返回，支持 Range/HEAD）
function rawGet(urlStr, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { reject(e); return; }
    const lib = u.protocol === 'http:' ? http : https;
    const headers = Object.assign({
      'User-Agent': UA,
      'Accept': '*/*',
      'Accept-Encoding': 'identity',
    }, opts.headers || {});
    const method = opts.method || 'GET';
    const req = lib.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method,
      headers,
      servername: u.hostname,
      timeout: opts.timeout || 15000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => { if (method !== 'HEAD') chunks.push(c); });
      res.on('end', () => {
        let buf = method === 'HEAD' ? Buffer.alloc(0) : Buffer.concat(chunks);
        try {
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          if (buf.length && enc === 'gzip') buf = zlib.gunzipSync(buf);
          else if (buf.length && enc === 'deflate') buf = zlib.inflateSync(buf);
          else if (buf.length && enc === 'br' && zlib.brotliDecompressSync) buf = zlib.brotliDecompressSync(buf);
        } catch (_) {}
        resolve({ statusCode: res.statusCode || 0, headers: res.headers || {}, body: buf });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => { try { req.destroy(new Error('timeout')); } catch (_) {} });
    req.on('error', reject);
    req.end();
  });
}

function setFlow(fkey, flow) {
  _flows.delete(fkey);
  _flows.set(fkey, flow);
  while (_flows.size > PROXY_MAX_FLOWS) {
    const k0 = _flows.keys().next().value;
    _flows.delete(k0);
  }
}

// 取 playback → 拉 m3u8 → 重写为本地路径（key / init / res / seg）
async function buildFlow(id, ep, variant) {
  const fkey = `${id}|${ep}|${variant}`;
  const pb = await fetchPlayback(id, ep);
  if (!pb.ok) throw new Error('playback 失败 ' + (pb.msg || ''));
  const src = variant === 'h' ? pb.hevc : variant === 'p' ? pb.preview : pb.main;
  if (!src || !/^https?:\/\//i.test(src)) throw new Error('无 ' + variant + ' 流');
  const pr = await rawGet(src, { timeout: 12000 });
  if (pr.statusCode !== 200) throw new Error('上游 m3u8 ' + pr.statusCode);
  const text = pr.body.toString('utf8');
  if (!/#EXTM3U/i.test(text)) throw new Error('m3u8 非 HLS');
  const flow = { id, ep, variant, segs: [], keys: [], inits: [], res: [], at: Date.now() };
  const base = `/xg/${id}/${ep}/${variant}`;
  const out = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.charAt(0) === '#') {
      let nl = line;
      if (/^#EXT-X-(KEY|MAP|MEDIA):/i.test(line) && /URI="/i.test(line)) {
        nl = line.replace(/URI="([^"]+)"/i, (m, uri) => {
          const abs = absUrl(uri, src);
          if (/^#EXT-X-KEY:/i.test(line)) {
            flow.keys.push(abs);
            return `URI="${base}/key/${flow.keys.length - 1}"`;
          }
          if (/^#EXT-X-MAP:/i.test(line)) {
            flow.inits.push(abs);
            return `URI="${base}/init/${flow.inits.length - 1}"`;
          }
          flow.res.push(abs);
          return `URI="${base}/res/${flow.res.length - 1}"`;
        });
      }
      out.push(nl);
      continue;
    }
    const abs = absUrl(line, src);
    if (!/^https?:\/\//i.test(abs)) { out.push(line); continue; }
    flow.segs.push(abs);
    out.push(`${base}/seg/${flow.segs.length - 1}.ts`);
  }
  if (!flow.segs.length) throw new Error('m3u8 无分片');
  setFlow(fkey, flow);
  return { flow, text: out.join('\n') + '\n' };
}

function flowUrl(flow, kind, idx) {
  if (kind === 'seg') return flow.segs[idx] || '';
  if (kind === 'key') return flow.keys[idx] || '';
  if (kind === 'init') return flow.inits[idx] || '';
  if (kind === 'res') return flow.res[idx] || '';
  return '';
}

async function handleProxy(req, res) {
  const u = new URL(req.url || '/', 'http://localhost');
  const p = u.pathname;
  const origin = req.headers.origin;
  const cors = origin
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Vary': 'Origin' }
    : { 'Access-Control-Allow-Origin': '*' };
  const send = (code, headers, body) => {
    try { res.writeHead(code, Object.assign({}, cors, headers || {})); res.end(body); } catch (_) {}
  };
  if (p === '/xg/health') return send(200, { 'Content-Type': 'text/plain' }, 'xg-ok');
  if (req.method === 'OPTIONS') {
    return send(204, { 'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS', 'Access-Control-Allow-Headers': '*', 'Access-Control-Max-Age': '600' });
  }
  const m = p.match(/^\/xg\/(\d+)\/(\d+)\/([mhp])\/(.+)$/);
  if (!m) return send(404, { 'Content-Type': 'text/plain' }, 'not found');
  const id = m[1];
  const ep = m[2];
  const variant = m[3];
  const tail = m[4];
  const fkey = `${id}|${ep}|${variant}`;
  let flow = _flows.get(fkey);

  if (tail === 'index.m3u8') {
    try {
      const r = await buildFlow(id, ep, variant);
      flow = r.flow;
      await log('info', `proxy m3u8 id=${id} ep=${ep} v=${variant} segs=${flow.segs.length} keys=${flow.keys.length}${flow.inits.length ? ' init=' + flow.inits.length : ''}`);
      return send(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' }, r.text);
    } catch (e) {
      await log('warn', `proxy m3u8 失败 id=${id} ep=${ep} v=${variant}: ${(e && e.message) || e}`);
      return send(502, { 'Content-Type': 'text/plain; charset=utf-8' }, 'm3u8 error');
    }
  }

  let kind = '';
  let idx = -1;
  let mt = tail.match(/^key\/(\d+)$/);
  if (mt) { kind = 'key'; idx = parseInt(mt[1], 10); }
  mt = tail.match(/^init\/(\d+)$/);
  if (!kind && mt) { kind = 'init'; idx = parseInt(mt[1], 10); }
  mt = tail.match(/^res\/(\d+)$/);
  if (!kind && mt) { kind = 'res'; idx = parseInt(mt[1], 10); }
  mt = tail.match(/^seg\/(\d+)\.ts$/);
  if (!kind && mt) { kind = 'seg'; idx = parseInt(mt[1], 10); }
  if (!kind || idx < 0) return send(404, { 'Content-Type': 'text/plain' }, 'not found');

  if (!flow) {
    try { flow = (await buildFlow(id, ep, variant)).flow; }
    catch (e) { return send(502, { 'Content-Type': 'text/plain; charset=utf-8' }, 'flow error'); }
  }
  let url = flowUrl(flow, kind, idx);
  const fwdHeaders = {};
  if (req.headers.range) fwdHeaders['Range'] = req.headers.range;
  const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
  let up = url ? await rawGet(url, { headers: fwdHeaders, method, timeout: 20000 }).catch(() => null) : null;

  // token 过期 / 线路刷新 / 分片索引变化：重建流再试一次
  if (!up || up.statusCode === 403 || up.statusCode === 404 || up.statusCode === 410 || up.statusCode >= 500) {
    try {
      const r = await buildFlow(id, ep, variant);
      flow = r.flow;
      url = flowUrl(flow, kind, idx);
      if (url) up = await rawGet(url, { headers: fwdHeaders, method, timeout: 20000 }).catch(() => null);
    } catch (_) {}
  }
  if (!url) return send(404, { 'Content-Type': 'text/plain' }, 'no such ' + kind);
  if (!up || !up.statusCode) return send(502, { 'Content-Type': 'text/plain; charset=utf-8' }, 'upstream error');
  if (up.statusCode >= 400) {
    await log('warn', `proxy ${kind} ${idx} 上游 ${up.statusCode} id=${id} ep=${ep} v=${variant}`);
  }
  const hdr = {
    'Content-Type': kind === 'seg' ? 'video/mp2t' : (up.headers['content-type'] || 'application/octet-stream'),
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
  };
  if (up.headers['content-length']) hdr['Content-Length'] = up.headers['content-length'];
  if (up.headers['content-range']) hdr['Content-Range'] = up.headers['content-range'];
  return send(up.statusCode, hdr, method === 'HEAD' ? undefined : up.body);
}

function listenProxy(port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      handleProxy(req, res).catch((e) => {
        try { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end('proxy error'); } catch (_) {}
        log('warn', `proxy 异常: ${(e && e.message) || e}`).catch(() => {});
      });
    });
    srv.on('error', (e) => { try { srv.close(); } catch (_) {} reject(e); });
    srv.listen(port, PROXY_HOST, () => {
      try { if (srv.unref) srv.unref(); } catch (_) {}
      resolve(srv);
    });
  });
}

async function startProxyServer() {
  if (_proxyServer) return _proxyPort;
  if (_proxyStarting) return _proxyStarting;
  _proxyStarting = (async () => {
    let srv = null;
    try { srv = await listenProxy(PROXY_PORT); }
    catch (_) { try { srv = await listenProxy(0); } catch (_2) { srv = null; } }
    if (!srv) { _proxyStarting = null; return 0; }
    srv.on('error', () => {});
    _proxyServer = srv;
    _proxyPort = srv.address().port;
    _proxyStarting = null;
    await log('info', `proxy 监听 ${PROXY_HOST}:${_proxyPort}`);
    return _proxyPort;
  })();
  return _proxyStarting;
}

// ---------- 五个方法 ----------
async function home(params) {
  try {
    params = params || {};
    let list = [];
    let banner = [];
    let status = 0;
    try {
      const r = await fetchText('/', HOME_TTL);
      status = r.statusCode;
      if (r.body) {
        list = parseCardsHtml(r.body, { host: HOST });
        banner = parseBanner(r.body, HOST);
      }
    } catch (e) {
      await log('warn', `home fetch 异常: ${(e && e.message) || e}`);
    }
    if (!list.length) {
      // 首页 HTML 结构变化时用 API 兜底（最新 20）
      const r2 = await apiGet(`/api/videos?sort=new&page=1&size=${PAGE_SIZE}`, 0);
      if (r2.ok && r2.data && Array.isArray(r2.data.items)) {
        list = r2.data.items.map((it) => vodFromApiItem(it, {})).filter(Boolean);
        await log('warn', `home html 无卡片，API 兜底 list=${list.length}`);
      }
    }
    await resolveCovers(list, HOST);
    await resolveCovers(banner, HOST, 'backgroundImage');
    await log('info', `home v=${SCRIPT_VERSION} host=${HOST} status=${status} list=${list.length} banner=${banner.length} pc=1`);
    return { class: CLASSES, filters: FILTERS, banner, page: 1, pagecount: 1, limit: PAGE_SIZE, total: list.length, list };
  } catch (e) {
    await log('error', `home 异常: ${(e && e.message) || e}`);
    return { class: CLASSES, filters: FILTERS, banner: [], page: 1, pagecount: 1, list: [] };
  }
}

async function categoryFromHtmlPath(path, page, typeName, typeId) {
  let r;
  try { r = await fetchText(path, CATEGORY_TTL); }
  catch (e) {
    await log('warn', `category html 异常 path=${path}: ${(e && e.message) || e}`);
    return { page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
  const list = parseCardsHtml(r.body || '', { host: HOST });
  if (typeName || typeId) {
    for (const it of list) {
      if (!it.type_name && typeName) it.type_name = typeName;
      if (!it.type_id && typeId) it.type_id = typeId;
    }
  }
  let pc = parseHtmlPageCount(r.body || '');
  if (!pc) pc = list.length ? page : 0;
  await resolveCovers(list, HOST);
  await log('info', `category v=${SCRIPT_VERSION} html path=${path} page=${page} list=${list.length} pages=${pc}`);
  return { page, pagecount: pc, total: pc ? pc * PAGE_SIZE : list.length, limit: PAGE_SIZE, list };
}

async function categoryFromHtml(slug, page, typeName, typeId) {
  const p = page > 1 ? `/${slug}/${page}/` : `/${slug}/`;
  return await categoryFromHtmlPath(p, page, typeName, typeId);
}

async function category(params) {
  try {
    params = params || {};
    const tid = normCat(pick(params, ['categoryId', 'type_id', 'tid', 'category_id', 'typeId']));
    const page = toPage(params);

    if (!tid || tid === 'home') {
      const h = await home(params);
      return { page: 1, pagecount: 1, limit: PAGE_SIZE, total: h.list.length, list: h.list };
    }

    // 1) AI 分类 → JSON API
    const ai = AI_CATS.find((c) => c.slug === tid);
    if (ai) {
      const sort = pickSort(params) || 'latest';
      const r = await apiGet(`/api/videos/category/${ai.slug}?sort=${sort}&page=${page}&size=${PAGE_SIZE}`, CATEGORY_TTL);
      if (r.ok && r.data && Array.isArray(r.data.items)) {
        const list = r.data.items.map((it) => vodFromApiItem(it, { type_id: ai.slug, type_name: ai.name })).filter(Boolean);
        const pg = r.data.pagination || {};
        const pagecount = Number(pg.pages || 0) || (list.length ? page : 0);
        const total = Number(pg.total || 0) || list.length;
        await resolveCovers(list, HOST);
        await log('info', `category v=${SCRIPT_VERSION} api id=${ai.slug} sort=${sort} page=${page} list=${list.length} pages=${pagecount} total=${total}`);
        return { page, pagecount, total, limit: PAGE_SIZE, list };
      }
      await log('warn', `category api 失败 id=${ai.slug} sort=${sort} page=${page} status=${r.statusCode} msg=${r.msg}`);
      return await categoryFromHtml(ai.slug, page, ai.name, ai.slug);
    }

    // 2) 最近上新 → /api/videos?sort=new
    if (tid === 'newest') {
      const r = await apiGet(`/api/videos?sort=new&page=${page}&size=${PAGE_SIZE}`, CATEGORY_TTL);
      if (r.ok && r.data && Array.isArray(r.data.items)) {
        const list = r.data.items.map((it) => vodFromApiItem(it, { type_id: 'newest', type_name: '最近上新' })).filter(Boolean);
        const pg = r.data.pagination || {};
        const pagecount = Number(pg.pages || 0) || (list.length ? page : 0);
        const total = Number(pg.total || 0) || list.length;
        await resolveCovers(list, HOST);
        await log('info', `category v=${SCRIPT_VERSION} api id=newest page=${page} list=${list.length} pages=${pagecount} total=${total}`);
        return { page, pagecount, total, limit: PAGE_SIZE, list };
      }
      await log('warn', `category api 失败 id=newest page=${page} status=${r.statusCode} msg=${r.msg}`);
      return await categoryFromHtml('newest', page, '最近上新', 'newest');
    }

    // 3) 精选推荐（只有 HTML）
    if (tid === 'recommend') {
      return await categoryFromHtml('recommend', page, '精选推荐', 'recommend');
    }

    // 4) 榜单（SSR 固定一页）
    if (tid.indexOf('ranks-') === 0) {
      const key = tid.slice(6);
      const name = RANK_KEYS[key] || '';
      try {
        const r = await fetchText(`/ranks/${encodeURIComponent(key)}/`, CATEGORY_TTL);
        if (r.statusCode < 400 && r.body) {
          const list = parseRankHtml(r.body, { host: HOST });
          for (const it of list) {
            if (!it.type_name && name) it.type_name = name;
            if (!it.type_id) it.type_id = tid;
          }
          await resolveCovers(list, HOST);
          await log('info', `category v=${SCRIPT_VERSION} rank key=${key} list=${list.length}`);
          return { page: 1, pagecount: 1, total: list.length, limit: PAGE_SIZE, list };
        }
        await log('warn', `rank 请求失败 key=${key} status=${r.statusCode}`);
      } catch (e) {
        await log('warn', `rank 异常 key=${key}: ${(e && e.message) || e}`);
      }
      return { page: 1, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
    }

    // 5) 标签页
    if (tid.indexOf('tag:') === 0) {
      const slug = tid.slice(4);
      const p = page > 1 ? `/tag/${encodeURIComponent(slug)}/page/${page}/` : `/tag/${encodeURIComponent(slug)}/`;
      return await categoryFromHtmlPath(p, page, slug, tid);
    }

    // 6) 兜底：按 HTML 分类路由尝试（/newest、其它 slug）
    return await categoryFromHtml(tid, page, '', tid);
  } catch (e) {
    await log('error', `category 异常: ${(e && e.message) || e}`);
    return { page: 1, pagecount: 0, total: 0, list: [] };
  }
}

async function detail(params) {
  try {
    params = params || {};
    const id = pickId(params);
    if (!id) {
      await log('warn', 'detail 缺少视频 id');
      return { list: [] };
    }
    let info = null;
    let via = 'api';
    const r = await apiGet(`/api/videos/${encodeURIComponent(id)}`, DETAIL_TTL);
    if (r.ok && r.data) info = r.data;
    else {
      await log('warn', `detail api 失败 id=${id} status=${r.statusCode} msg=${r.msg}`);
      via = 'html';
      info = await detailFromHtml(id);
    }
    if (!info) {
      await log('error', `detail 失败 id=${id}`);
      return { list: [] };
    }
    const title = cleanText(info.title || '') || `西瓜短剧 ${id}`;
    let pic = absUrl(info.cover || info.coverSrc || info.posterSrc || info.pic || '');
    if (pic && COVER_INLINE) pic = await resolveCover(pic, HOST);
    const desc = cleanText(info.description || '');
    const tags = Array.isArray(info.tags)
      ? info.tags.map((t) => cleanText(typeof t === 'object' && t ? t.name : t)).filter(Boolean)
      : [];
    const epNums = normalizeEpisodes(info);
    const episodes = epNums.map((n) => ({ name: '第' + n + '集', playId: 'xg_' + id + '_' + n }));
    const sources = [{ name: '西瓜短剧', episodes }];
    const remarks = detailRemarks(info, epNums.length);
    let typeName = '';
    if (Array.isArray(info.breadcrumb) && info.breadcrumb.length) {
      const first = info.breadcrumb[0];
      const nm = first && (first.name || first.title);
      if (nm) typeName = cleanText(nm);
    }
    const yearM = String(info.created_at || '').match(/(\d{4})/);
    const item = {
      vod_id: String(id),
      vod_name: title,
      vod_pic: pic,
      type_name: typeName,
      vod_year: yearM ? yearM[1] : '',
      vod_remarks: remarks,
      vod_content: desc,
      vod_tag: tags.join(','),
      vod_play_sources: sources,
      vod_play_from: '西瓜短剧',
      vod_play_url: episodes.map((e) => `${e.name}$${e.playId}`).join('#'),
    };
    await log('info', `detail v=${SCRIPT_VERSION} id=${id} title="${title}" eps=${episodes.length} pic=${pic ? (/^data:/i.test(pic) ? 'data(' + Math.round(pic.length * 0.75 / 1024) + 'KB)' : 'url') : 'n'} src=${via}`);
    return { list: [item] };
  } catch (e) {
    await log('error', `detail 异常: ${(e && e.message) || e}`);
    return { list: [] };
  }
}

async function search(params) {
  try {
    params = params || {};
    const kw = cleanText(pick(params, ['keyword', 'wd', 'q', 'kw', 'search', 'key', 'searchKey']));
    const page = toPage(params);
    if (!kw) return { page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };

    const r = await apiGet(`/api/search?q=${encodeURIComponent(kw)}&page=${page}&size=${PAGE_SIZE}`, SEARCH_TTL);
    if (r.ok && r.data && Array.isArray(r.data.items)) {
      const list = r.data.items.map((it) => vodFromApiItem(it, {})).filter(Boolean);
      const pg = r.data.pagination || {};
      const pagecount = Number(pg.pages || 0);
      const total = Number(pg.total || 0);
      await resolveCovers(list, HOST);
      await log('info', `search v=${SCRIPT_VERSION} api kw=${kw} page=${page} list=${list.length} pages=${pagecount} total=${total}`);
      return { page, pagecount, total, limit: PAGE_SIZE, list };
    }
    await log('warn', `search api 失败 kw=${kw} page=${page} status=${r.statusCode} msg=${r.msg}`);

    // HTML 兜底：/search/{kw}/ 与 /search/{kw}/{page}/
    const path = page > 1 ? `/search/${encodeURIComponent(kw)}/${page}/` : `/search/${encodeURIComponent(kw)}/`;
    try {
      const h = await fetchText(path, SEARCH_TTL);
      const list = parseCardsHtml(h.body || '', { host: HOST });
      let pc = parseHtmlPageCount(h.body || '');
      if (!pc) pc = list.length ? page : 0;
      await resolveCovers(list, HOST);
      await log('info', `search v=${SCRIPT_VERSION} html kw=${kw} page=${page} list=${list.length} pages=${pc}`);
      return { page, pagecount: pc, total: pc ? pc * PAGE_SIZE : list.length, limit: PAGE_SIZE, list };
    } catch (e) {
      await log('warn', `search html 异常 kw=${kw}: ${(e && e.message) || e}`);
    }
    return { page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  } catch (e) {
    await log('error', `search 异常: ${(e && e.message) || e}`);
    return { page: 1, pagecount: 0, total: 0, list: [] };
  }
}

async function play(params, context) {
  const baseHeader = { 'User-Agent': UA, 'Referer': `${HOST}/` };
  try {
    params = params || {};
    const pid = decodePlayId(pick(params, ['playId', 'play_id', 'id', 'url']), params);
    if (!pid) {
      await log('warn', `play 缺少/无法解析 playId=${str(pick(params, ['playId', 'play_id', 'id']))}`);
      return { urls: [], flag: FLAG, parse: 0 };
    }
    const id = pid.id;
    const ep = pid.ep || 1;
    const header = { 'User-Agent': UA, 'Referer': `${HOST}/video/${id}/` };

    let pb = await fetchPlayback(id, ep);
    if (!pb.ok) {
      await log('warn', `play playback 失败 id=${id} ep=${ep} msg=${pb.msg}，重试一次`);
      pb = await fetchPlayback(id, ep);
    }
    if (pb.ok) {
      // 优先走脚本内本地代理：宿主播放器（web 页面）会带 `Origin: http://<host>:<port>`，
      // 带端口 Origin/Referer 会被站点 EdgeOne WAF 567 拦截导致一直转；本地代理出站时不带 Origin/Referer。
      if (wantProxy(context)) {
        try {
          const port = await startProxyServer();
          if (port) {
            const base = proxyBaseFor(context);
            const purls = [];
            if (pb.main) purls.push({ name: '主线', url: `${base}/xg/${id}/${ep}/m/index.m3u8` });
            if (pb.hevc && pb.hevc !== pb.main) purls.push({ name: 'H265', url: `${base}/xg/${id}/${ep}/h/index.m3u8` });
            if (pb.preview && pb.preview !== pb.main && pb.preview !== pb.hevc) purls.push({ name: '预览', url: `${base}/xg/${id}/${ep}/p/index.m3u8` });
            if (purls.length) {
              let htxt = 'fail';
              let mtxt = '';
              try {
                const hr = await rawGet(`${base}/xg/health`, { timeout: 3000 });
                htxt = hr.statusCode === 200 ? 'ok' : String(hr.statusCode || 'ERR');
              } catch (e) { htxt = 'ERR'; }
              try {
                const pr = await rawGet(purls[0].url, { timeout: 10000 });
                const okHls = pr.statusCode === 200 && /#EXTM3U/.test(pr.body.toString('utf8'));
                mtxt = ` m3u8=${pr.statusCode}/${pr.body.length}B/${okHls ? 'hls' : 'bad'}`;
              } catch (e) { mtxt = ' m3u8=ERR'; }
              await log('info', `play v=${SCRIPT_VERSION} proxy=${base} health=${htxt}${mtxt} id=${id} ep=${ep} urls=${purls.length}`);
              return { url: purls[0].url, urls: purls, flag: FLAG, header: { 'User-Agent': UA }, parse: 0 };
            }
          }
        } catch (e) {
          await log('warn', `play 本地代理异常，回退直链: ${(e && e.message) || e}`);
        }
      }
      const urls = [];
      if (pb.main) urls.push({ name: '主线', url: absUrl(pb.main) });
      if (pb.hevc && pb.hevc !== pb.main) urls.push({ name: 'H265', url: absUrl(pb.hevc) });
      if (pb.preview && pb.preview !== pb.main && pb.preview !== pb.hevc) urls.push({ name: '预览', url: absUrl(pb.preview) });
      const clean = urls.filter((x) => /^https?:\/\//i.test(x.url));
      if (clean.length) {
        // 自检：用脚本所在网络探活候选流，日志里能看到宿主侧是否可达（排查「一直在转」）
        const probes = [];
        for (let i = 0; i < clean.length && i < 3; i++) {
          let ptxt = '';
          let pok = false;
          try {
            const pr = await httpRequest(clean[i].url, { headers: { 'User-Agent': UA, 'Referer': header['Referer'] }, timeout: 8000 });
            pok = pr.statusCode === 200 && /#EXTM3U/.test(pr.body || '');
            ptxt = `probe${i}=${pr.statusCode}/${(pr.body || '').length}B/${pok ? 'm3u8' : 'other'}`;
          } catch (e) {
            ptxt = `probe${i}=ERR:${(e && e.message) || e}`;
          }
          probes.push({ pok, ptxt });
        }
        const okIdx = probes.findIndex((x) => x.pok);
        if (okIdx > 0) {
          const pick = clean.splice(okIdx, 1)[0];
          clean.unshift(pick);
        }
        await log('info', `play v=${SCRIPT_VERSION} ok id=${id} ep=${ep} urls=${clean.length} ${probes.map((x) => x.ptxt).join(' ')} first=${clean[0].url.slice(0, 110)}`);
        return { url: clean[0].url, urls: clean, flag: FLAG, header, parse: 0 };
      }
      await log('warn', `play playback 无可用流 id=${id} ep=${ep} streams=${Object.keys((pb.raw && pb.raw.streams) || {}).join(',')}`);
    }
    await log('error', `play 失败 id=${id} ep=${ep}`);
    return { urls: [], flag: FLAG, header, parse: 0 };
  } catch (e) {
    await log('error', `play 异常: ${(e && e.message) || e}`);
    return { urls: [], flag: FLAG, header: baseHeader, parse: 0 };
  }
}

const EXPORTS = { home, category, detail, search, play };
module.exports = EXPORTS;
if (runner && typeof runner.run === 'function') {
  try { runner.run(module.exports); } catch (e) {}
} else if (require.main === module) {
  (async () => {
    const method = String(process.argv[2] || 'home');
    let p = {};
    try { p = JSON.parse(process.argv[3] || '{}'); } catch (_) {}
    const fn = EXPORTS[method];
    if (typeof fn !== 'function') {
      try { process.stderr.write(`unknown method: ${method}\n`); } catch (_) {}
      process.exitCode = 1;
      return;
    }
    try {
      const out = await fn(p);
      process.stderr.write(JSON.stringify(out) + '\n');
    } catch (e) {
      process.stderr.write(`ERR ${(e && e.message) || e}\n`);
      process.exitCode = 1;
    }
  })();
}
