/**
 * @name 小黄书
 * @version 1.1.0
 * @description 小黄书 xChina（https://xchina.co/）：华语成人综合站，日本AV/国产/电影/AI/标签/传媒系列/多条件搜索；内置 HTTP/2 浏览器指纹请求过 Cloudflare（不依赖外部模块）。主域被阻断时自动故障切换到官方镜像（xchina.me / tw.xchina.co），m3u8 域名跟随实际可用源站，可用源站写入 SDK 缓存 12 小时复用。封面 webp 原图直链（ACAO:*），HLS AES-128 加密流在网页端自动走本地轻量中转（仅中转 m3u8/KEY，TS 分片直连 CDN 且 header 为空避开宿主 proxy-play），原生播放器直链无 header 播放。
 * @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/小黄书.js
 *
 * 【环境变量】
 *  SITE_API / XCHINA_HOST     手动指定站点源站（默认 https://xchina.co，失败自动切换 xchina.me / tw.xchina.co）
 *  XCHINA_UA                  自定义浏览器 User-Agent
 *  XCHINA_TIMEOUT             页面请求超时毫秒，默认 12000
 *  XCHINA_COOKIE              可选自定义 Cookie（默认不带 Cookie，实测不带 Cookie 过 CF 更稳定）
 *  XCHINA_RELAY               本地 m3u8/KEY 中转开关：1 自动（默认，网页端走中转），0 全部直链，force 强制全端中转
 *  XCHINA_RELAY_PORT          本地中转监听端口，默认 10152（占用时自动改用空闲端口）
 *  XCHINA_RELAY_BASE          自定义对外可访问的中转根地址（如 http://192.168.1.5:10152）
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/小黄书.js

let OmniBox;
try {
  OmniBox = require('omnibox_sdk');
} catch (_) {
  OmniBox = {
    log() {},
    getCache() { return null; },
    setCache() { return Promise.resolve(); },
  };
}

let runner;
try {
  runner = require('spider_runner');
} catch (_) {
  runner = { run() {} };
}

const http = require('http');
const https = require('https');
const http2 = require('http2');
const zlib = require('zlib');
const os = require('os');

// 防 stdout 污染（runner 通过 stdout 输出最终 JSON）
(function installStdoutGuard() {
  if (process.env.XCHINA_NO_STDOUT_GUARD === '1') return;
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = function (chunk, encoding, cb) {
    const s = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
    const t = s.trim();
    if (t.startsWith('{') || t.startsWith('[')) return origWrite(chunk, encoding, cb);
    if (s) process.stderr.write(s);
    if (typeof encoding === 'function') encoding();
    else if (typeof cb === 'function') cb();
    return true;
  };
})();

const DEFAULT_ORIGIN = String(process.env.SITE_API || process.env.XCHINA_HOST || 'https://xchina.co').replace(/\/+$/, '');
const ORIGIN_POOL = Array.from(new Set([
  DEFAULT_ORIGIN,
  'https://xchina.co',
  'https://xchina.me',
  'https://tw.xchina.co',
].map((s) => s.replace(/\/+$/, ''))));

// 内容站主机判定（镜像 xchina.me / tw.xchina.co 与主域同构，均提供页面与 /hls/）
function isSiteHost(hostname) {
  return /(^|\.)xchina\.(co|me)$/i.test(String(hostname || ''));
}
const ORIGIN_CACHE_KEY = 'xchina:origin:v1';
let originCacheTried = false;
let lastSavedOrigin = '';

const USER_AGENT = process.env.XCHINA_UA ||
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const PLAYER_UA = 'ExoPlayerLib/2.19.1';
const PAGE_TIMEOUT = Math.max(4000, Number(process.env.XCHINA_TIMEOUT || 12000));
const CUSTOM_COOKIE = String(process.env.XCHINA_COOKIE || '').trim();
const RELAY_OPT = String(process.env.XCHINA_RELAY || '1').toLowerCase();
const RELAY_PORT_DEFAULT = Number(process.env.XCHINA_RELAY_PORT || 10152);
const RELAY_PUBLIC_BASE = String(process.env.XCHINA_RELAY_BASE || '').replace(/\/+$/, '');

let activeOrigin = DEFAULT_ORIGIN;
const pageCache = new Map();

function emitLog(level, msg) {
  const text = `[xchina][${level}] ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`;
  try {
    const r = OmniBox.log(level, text);
    if (r && typeof r.catch === 'function') r.catch(() => {});
  } catch (_) {}
  try { process.stderr.write(text + '\n'); } catch (_) {}
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (_) { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch (_) { return ''; } });
}

function cleanText(s) {
  return decodeEntities(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function absUrl(raw, base) {
  const u = String(raw || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  try { return new URL(u, base || activeOrigin).href; } catch (_) { return u; }
}

function browserHeaders(pathOrUrl, extra, refererPath) {
  const headers = {
    'user-agent': USER_AGENT,
    'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'accept-language': 'zh-CN,zh;q=0.9',
    'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"macOS"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': refererPath ? 'same-origin' : 'none',
    'sec-fetch-user': '?1',
    'upgrade-insecure-requests': '1',
  };
  if (refererPath) headers.referer = refererPath;
  if (CUSTOM_COOKIE) headers.cookie = CUSTOM_COOKIE;
  return Object.assign(headers, extra || {});
}

function decompressBody(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  try {
    if (enc.includes('br')) return zlib.brotliDecompressSync(buf);
    if (enc.includes('gzip')) return zlib.gunzipSync(buf);
    if (enc.includes('deflate')) return zlib.inflateSync(buf);
  } catch (_) {}
  return buf;
}

function h2Fetch(url, headers, timeoutMs, maxRedirects = 4) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const origin = u.origin;
    let client;
    try {
      client = http2.connect(origin, { timeout: timeoutMs });
    } catch (e) { return reject(e); }
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      try { client.close(); } catch (_) {}
      fn(val);
    };
    const timer = setTimeout(() => finish(reject, new Error('h2 timeout')), timeoutMs + 1500);
    client.on('error', (e) => { clearTimeout(timer); finish(reject, e); });
    const h2Headers = { ':method': 'GET', ':path': u.pathname + u.search || '/' };
    for (const [k, v] of Object.entries(headers || {})) {
      const lk = k.toLowerCase();
      if (lk !== 'host' && !lk.startsWith(':')) h2Headers[lk] = String(v);
    }
    let req;
    try { req = client.request(h2Headers); } catch (e) { clearTimeout(timer); finish(reject, e); return; }
    const chunks = [];
    let status = 0;
    let rh = {};
    req.on('response', (h) => { status = Number(h[':status'] || 0); rh = h; });
    req.on('data', (d) => chunks.push(d));
    req.on('error', (e) => { clearTimeout(timer); finish(reject, e); });
    req.on('end', () => {
      clearTimeout(timer);
      const cleanHeaders = {};
      for (const [k, v] of Object.entries(rh || {})) {
        if (!k.startsWith(':')) cleanHeaders[k] = v;
      }
      const raw = Buffer.concat(chunks);
      const body = decompressBody(raw, cleanHeaders['content-encoding']);
      if ([301, 302, 303, 307, 308].includes(status) && cleanHeaders.location && maxRedirects > 0) {
        const next = absUrl(String(cleanHeaders.location), url);
        if (next) {
          finish(resolve, h2Fetch(next, headers, timeoutMs, maxRedirects - 1));
          return;
        }
      }
      finish(resolve, {
        status,
        headers: cleanHeaders,
        buffer: body,
        text: body.toString('utf8'),
        finalUrl: url,
        transport: 'h2',
      });
    });
    req.end();
  });
}

function h1Fetch(url, headers, timeoutMs, maxRedirects = 4, binaryAsBuffer = false) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const mod = isHttps ? https : http;
    const reqHeaders = {};
    for (const [k, v] of Object.entries(headers || {})) {
      const lk = k.toLowerCase();
      if (!lk.startsWith(':')) reqHeaders[lk] = v;
    }
    reqHeaders['accept-encoding'] = 'identity';
    if (!reqHeaders['user-agent'] && !reqHeaders['User-Agent']) reqHeaders['User-Agent'] = USER_AGENT;
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: reqHeaders,
      timeout: timeoutMs,
      rejectUnauthorized: false,
      servername: u.hostname,
    }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && maxRedirects > 0) {
        res.resume();
        const next = absUrl(String(res.headers.location), url);
        if (next) {
          resolve(h1Fetch(next, headers, timeoutMs, maxRedirects - 1, binaryAsBuffer));
          return;
        }
      }
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const body = decompressBody(raw, res.headers['content-encoding']);
        resolve({
          status,
          headers: res.headers || {},
          buffer: body,
          text: body.toString('utf8'),
          finalUrl: url,
          transport: 'h1',
          binary: binaryAsBuffer,
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('h1 timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function h2OrH1Page(url, extraHeaders, referer, timeoutMs) {
  try {
    return await h2Fetch(url, browserHeaders(url, extraHeaders, referer), timeoutMs, 4);
  } catch (_) {
    return await h1Fetch(url, browserHeaders(url, extraHeaders, referer), timeoutMs, 4);
  }
}

async function fetchPage(pathOrUrl, ttlMs = 45000, refererPath = '') {
  const now = Date.now();
  if (pathOrUrl.startsWith('https://') || pathOrUrl.startsWith('http://')) {
    // 站内绝对链接走源站池；其它域直接请求
    let parsed = null;
    try { parsed = new URL(pathOrUrl); } catch (_) {}
    if (!parsed || !isSiteHost(parsed.hostname)) {
      const r = await h2OrH1Page(pathOrUrl, {}, '', PAGE_TIMEOUT);
      return { status: r.status, text: r.text, origin: new URL(r.finalUrl || pathOrUrl).origin };
    }
  }
  const cleanPath = pathOrUrl.startsWith('http') ? new URL(pathOrUrl).pathname + new URL(pathOrUrl).search : pathOrUrl;
  const cacheKey = cleanPath;
  const hit = pageCache.get(cacheKey);
  if (hit && now - hit.at < hit.ttl) {
    return { status: 200, text: hit.text, origin: hit.origin };
  }

  if (!originCacheTried) {
    originCacheTried = true;
    try {
      const c = await OmniBox.getCache(ORIGIN_CACHE_KEY);
      const cached = c && (typeof c === 'string' ? c : c.origin);
      if (cached && ORIGIN_POOL.includes(cached) && cached !== activeOrigin) {
        activeOrigin = cached;
        emitLog('info', `使用缓存可用源站 ${cached}`);
      }
    } catch (_) {}
  }
  const origins = [activeOrigin, ...ORIGIN_POOL.filter((o) => o !== activeOrigin)];
  let lastErr = '';
  for (const origin of origins) {
    const url = origin + cleanPath;
    const maxAttempts = origin === origins[0] ? 3 : 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        // 首次用冷启动导航指纹（sec-fetch-site:none，不带 Referer）最稳定；重试再换同源 Referer（必须绝对 URL）
        const extra = attempt === 2 ? { 'sec-fetch-site': 'same-origin' } : {};
        const ref = attempt === 1 ? '' : (refererPath ? origin + refererPath : origin + '/videos/new');
        const r = await h2OrH1Page(url, extra, ref, PAGE_TIMEOUT);
        const st = r.status || 0;
        const txt = r.text || '';
        if (st >= 200 && st < 300 && txt.length > 5000 && !/Attention Required|Just a moment/i.test(txt.slice(0, 4000))) {
          activeOrigin = origin;
          if (origin !== lastSavedOrigin) {
            lastSavedOrigin = origin;
            try {
              const w = OmniBox.setCache(ORIGIN_CACHE_KEY, { origin, at: Date.now() }, 43200);
              if (w && typeof w.catch === 'function') w.catch(() => {});
            } catch (_) {}
            if (origin !== DEFAULT_ORIGIN) emitLog('info', `源站切换为 ${origin}`);
          }
          if (pageCache.size > 400) pageCache.clear();
          pageCache.set(cacheKey, { at: Date.now(), ttl: ttlMs, text: txt, origin });
          return { status: st, text: txt, origin };
        }
        lastErr = `HTTP ${st} len=${txt.length}`;
        if (st === 404) return { status: 404, text: '', origin };
      } catch (e) {
        lastErr = e.message;
      }
      if (attempt < maxAttempts) {
        await new Promise((res) => setTimeout(res, 350 * attempt + 150));
      }
    }
  }
  emitLog('error', `页面请求全部源站失败 path=${cleanPath} err=${lastErr}`);
  return { status: 0, text: '', origin: activeOrigin };
}

// ---------- 分类与筛选 ----------

const CLASS_DEFS = [
  { type_id: 'new', type_name: '最新影片', path: '/videos/new', sortable: false },
  { type_id: 'jav', type_name: '日本AV', path: '/video-category/jav' },
  { type_id: 'cn', type_name: '国产', path: '/video-category/cn' },
  { type_id: 'movie', type_name: '电影', path: '/video-category/movie' },
  { type_id: 'ai', type_name: 'AI视频', path: '/video-category/ai' },
  { type_id: 'other', type_name: '其他', path: '/video-category/other' },
  { type_id: 'tag:sub', type_name: '中文字幕', path: '/video-tag/sub' },
  { type_id: 'tag:reduced', type_name: '马赛克破解', path: '/video-tag/reduced' },
  { type_id: 'tag:leak', type_name: '无码流出', path: '/video-tag/leak' },
  { type_id: 'tag:vertical', type_name: '竖屏', path: '/video-tag/vertical' },
  { type_id: 'series:5', type_name: '无码', path: '/video-series/5' },
  { type_id: 'series:4', type_name: '有码', path: '/video-series/4' },
  { type_id: 'series:21', type_name: '麻豆传媒', path: '/video-series/21' },
  { type_id: 'series:20', type_name: '糖心Vlog', path: '/video-series/20' },
  { type_id: 'series:70', type_name: '蜜桃传媒', path: '/video-series/70' },
  { type_id: 'series:133', type_name: '星空传媒', path: '/video-series/133' },
  { type_id: 'series:89', type_name: 'FC2', path: '/video-series/89' },
  { type_id: 'series:8', type_name: '香蕉视频', path: '/video-series/8' },
  { type_id: 'series:120', type_name: '天美传媒', path: '/video-series/120' },
  { type_id: 'series:27', type_name: '探花', path: '/video-series/27' },
  { type_id: 'series:33', type_name: '果冻传媒', path: '/video-series/33' },
  { type_id: 'series:18', type_name: '杏吧', path: '/video-series/18' },
  { type_id: 'series:42', type_name: '精东影业', path: '/video-series/42' },
  { type_id: 'series:62', type_name: '模特私拍', path: '/video-series/62' },
  { type_id: 'series:78', type_name: '爱豆传媒', path: '/video-series/78' },
  { type_id: 'series:61', type_name: '华语', path: '/video-series/61' },
  { type_id: 'series:137', type_name: '韩国', path: '/video-series/137' },
  { type_id: 'series:118', type_name: '欧美', path: '/video-series/118' },
  { type_id: 'series:44', type_name: '热舞', path: '/video-series/44' },
];

const SORT_FILTER_ITEMS = [
  { n: '最新', v: '' },
  { n: '观看最多', v: 'read' },
  { n: '评论最多', v: 'comment' },
  { n: '时长最长', v: 'length' },
];

function buildHomeFilters() {
  const out = {};
  for (const d of CLASS_DEFS) {
    if (d.sortable === false) continue;
    out[d.type_id] = [{ key: 'sort', name: '排序', init: '', value: SORT_FILTER_ITEMS }];
  }
  return out;
}

function extractSort(params) {
  const p = params || {};
  let sort = '';
  for (const src of [p.filters, p.extend, p.ext]) {
    if (!src) continue;
    if (typeof src === 'object' && !Array.isArray(src)) {
      if (src.sort !== undefined && src.sort !== null) sort = String(src.sort);
    } else if (Array.isArray(src)) {
      for (const item of src) {
        if (item && (item.key === 'sort' || item.name === 'sort')) sort = String(item.value !== undefined ? item.value : item.v || '');
      }
    }
  }
  if (['read', 'comment', 'length'].includes(sort)) return sort;
  return '';
}

function resolveCategoryBase(categoryId) {
  const raw = String(categoryId || 'new').trim();
  const known = CLASS_DEFS.find((c) => c.type_id === raw);
  if (known) return known;
  let path = raw;
  try {
    if (/^https?:\/\//i.test(raw)) path = new URL(raw).pathname;
  } catch (_) {}
  path = path.replace(/^\/+|\/+$/g, '');
  // 兼容剥掉末段页码后的分类路径
  path = path.replace(/\/\d+$/, '');
  if (/^(video-category\/[a-zA-Z0-9_-]+|video-tag\/[a-zA-Z0-9_-]+|video-series\/\d+|videos\/new)$/.test(path)) {
    return { type_id: categoryId, type_name: '视频', path: '/' + path, sortable: true };
  }
  if (/^video-category\/\d+$/i.test(path)) {
    return { type_id: categoryId, type_name: '视频', path: '/video-category/' + path.split('/')[1], sortable: true };
  }
  if (/^(sub|reduced|leak|vertical)$/.test(path)) {
    return { type_id: categoryId, type_name: '标签', path: '/video-tag/' + path, sortable: true };
  }
  if (/^\d+$/.test(path)) {
    return { type_id: categoryId, type_name: '系列', path: '/video-series/' + path, sortable: true };
  }
  return { type_id: categoryId, type_name: '最新影片', path: '/videos/new', sortable: false };
}

// ---------- 列表解析 ----------

function parseList(html, baseOrigin) {
  const origin = baseOrigin || activeOrigin;
  let scope = String(html || '');
  const mStart = scope.indexOf('<main');
  if (mStart >= 0) {
    const mEnd = scope.indexOf('</main>', mStart);
    scope = scope.slice(mStart, mEnd > mStart ? mEnd : scope.length);
  }
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href="(?:https?:\/\/[^"/]+)?\/video\/([0-9a-f]{10,20})"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(scope)) !== null) {
    const id = m[1];
    const inner = m[2] || '';
    if (seen.has(id)) continue;
    // 真实视频卡片都带封面 <img>，可过滤导航/文字链
    const imgTag = (inner.match(/<img\b[^>]*>/i) || [])[0] || '';
    if (!imgTag) continue;
    seen.add(id);
    let pic = '';
    const srcM = imgTag.match(/\bsrc="([^"]+)"/i) || inner.match(/\bsrc="([^"]+)"/i);
    const dsM = imgTag.match(/\bdata-src="([^"]+)"/i);
    if (srcM && !srcM[1].startsWith('data:')) pic = srcM[1];
    else if (dsM) pic = dsM[1];
    if (!pic) pic = `https://r2.xchina.download/cover/${id}.webp`;

    const altM = imgTag.match(/\balt="([^"]*)"/i);
    let title = altM ? decodeEntities(altM[1]).trim() : '';
    if (!title) {
      const spans = [...inner.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((x) => cleanText(x[1])).filter(Boolean);
      title = spans.find((s) => s.length > 6 && !/\d+:\d{2}/.test(s) && !/^\d{4}-\d{2}-\d{2}$/.test(s)) || `视频 ${id}`;
    }
    const pills = [...inner.matchAll(/class="[^"]*cover-pill[^"]*"[^>]*>([\s\S]*?)<\/span>/gi)].map((x) => cleanText(x[1]));
    const dur = pills.find((p) => /^\d{1,3}:\d{2}(?::\d{2})?$/.test(p)) || '';
    const dm = inner.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    const date = dm ? dm[1] : '';
    const remarks = [dur, date].filter(Boolean).join(' · ');

    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: absUrl(pic, origin),
      vod_remarks: remarks,
      vod_tag: 'video',
      type_id: 'video',
      type_name: '视频',
    });
  }
  return out;
}

function parsePageMeta(html, page, listCount, isSearch) {
  const txt = String(html || '');
  let pagecount = 0;
  const jumpM = txt.match(/<form[^>]*data-page-jump[^>]*data-total="(\d+)"[^>]*>/i) ||
    txt.match(/<form[^>]*data-total="(\d+)"[^>]*data-page-jump[^>]*>/i);
  if (jumpM) pagecount = parseInt(jumpM[1], 10) || 0;
  if (!pagecount) {
    // 从分页 nav 中提取最大数字页码
    const navM = txt.match(/<nav[^>]*aria-label="分页"[\s\S]*?<\/nav>/i);
    const navTxt = navM ? navM[0] : '';
    const nums = [...navTxt.matchAll(/\/(\d+)(?:"|'|\?)/g)].map((m) => parseInt(m[1], 10));
    if (isSearch) {
      const qNums = [...navTxt.matchAll(/[?&]page=(\d+)/g)].map((m) => parseInt(m[1], 10));
      nums.push(...qNums);
    }
    pagecount = nums.length ? Math.max(page, ...nums) : 0;
  }
  const hasNext = /data-page-next\b/i.test(txt);
  if (hasNext && pagecount <= page) pagecount = page + 1;
  if (!hasNext && pagecount < page) pagecount = Math.max(1, page - (listCount === 0 ? 1 : 0));
  if (!pagecount && listCount > 0) pagecount = page;
  if (!listCount) pagecount = pagecount > 1 && page <= pagecount ? pagecount : (pagecount || 0);

  let total = 0;
  const cntM = txt.match(/共\s*([\d,]+)\s*[部条]/);
  if (cntM) total = parseInt(cntM[1].replace(/,/g, ''), 10) || 0;
  if (!total) total = pagecount > 1 ? (pagecount - 1) * Math.max(listCount, 1) : listCount;
  return { page, pagecount, total, limit: listCount };
}

// ---------- 五方法 ----------

async function home(params, context) {
  const cls = CLASS_DEFS.map((d) => ({ type_id: d.type_id, type_name: d.type_name }));
  const filters = buildHomeFilters();
  try {
    emitLog('info', `home 开始 activeOrigin=${activeOrigin}`);
    const r = await fetchPage('/videos/new', 30000);
    const list = r.text ? parseList(r.text, r.origin) : [];
    emitLog('info', `home 返回分类=${cls.length} 列表=${list.length} status=${r.status}`);
    return { class: cls, filters, list, page: 1, pagecount: 1, total: list.length, limit: list.length, parse: 0, jx: 0 };
  } catch (e) {
    emitLog('error', `home 异常: ${e.message}`);
    return { class: cls, filters, list: [], page: 1, pagecount: 0, total: 0, limit: 0, parse: 0, jx: 0 };
  }
}

async function category(params, context) {
  const p = params || {};
  const rawId = p.categoryId || p.type_id || p.tid || p.id || 'new';
  const page = Math.max(1, Number(p.page || 1) || 1);
  const base = resolveCategoryBase(rawId);
  const sort = base.sortable === false ? '' : extractSort(p);
  const path = `${base.path}${page > 1 ? '/' + page : ''}${sort ? '?sort=' + sort : ''}`;
  try {
    emitLog('info', `category id=${rawId} page=${page} sort=${sort} path=${path}`);
    const r = await fetchPage(path, 30000);
    if (r.status === 404) return { page, pagecount: Math.max(0, page - 1), total: 0, limit: 0, list: [] };
    const list = r.text ? parseList(r.text, r.origin) : [];
    const meta = parsePageMeta(r.text, page, list.length, false);
    emitLog('info', `category 返回 list=${list.length} pagecount=${meta.pagecount} total=${meta.total}`);
    return { ...meta, list };
  } catch (e) {
    emitLog('error', `category 异常: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function search(params, context) {
  const p = params || {};
  const keyword = String(p.keyword || p.wd || p.q || '').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (!keyword) {
    emitLog('info', 'search 关键词为空，返回空列表');
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
  const path = `/search?q=${encodeURIComponent(keyword)}&type=video${page > 1 ? '&page=' + page : ''}`;
  try {
    emitLog('info', `search keyword=${keyword} page=${page}`);
    const r = await fetchPage(path, 30000, '/search');
    if (r.status === 404) return { page, pagecount: 0, total: 0, limit: 0, list: [] };
    let list = r.text ? parseList(r.text, r.origin) : [];
    // 搜索页首屏可能有“猜你喜欢/模型”推荐卡片混入 main 之前的块；parseList 已限定 <main> 与封面卡片
    const meta = parsePageMeta(r.text, page, list.length, true);
    emitLog('info', `search 返回 list=${list.length} pagecount=${meta.pagecount}`);
    return { ...meta, list };
  } catch (e) {
    emitLog('error', `search 异常: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

function extractJsonLd(html) {
  const out = [];
  const re = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    try {
      const j = JSON.parse(m[1]);
      if (Array.isArray(j)) out.push(...j);
      else if (j && Array.isArray(j['@graph'])) out.push(...j['@graph']);
      else out.push(j);
    } catch (_) {}
  }
  return out;
}

function isoDurationToText(dur) {
  const m = String(dur || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (!m) return '';
  const h = Number(m[1] || 0), mi = Number(m[2] || 0), s = Number(m[3] || 0);
  if (!h && !mi && !s) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(mi)}:${pad(s)}` : `${mi}:${pad(s)}`;
}

async function detail(params, context) {
  const p = params || {};
  let rawId = String(p.videoId || p.video_id || p.vod_id || p.vodId || p.id || (Array.isArray(p.ids) ? p.ids[0] : p.ids) || '').trim();
  const m = rawId.match(/\/video\/([0-9a-f]{10,20})/i) || rawId.match(/^([0-9a-f]{10,20})$/i);
  const id = m ? m[1] : '';
  if (!id) {
    emitLog('error', `detail 无效 videoId: ${rawId}`);
    return { list: [] };
  }
  try {
    emitLog('info', `detail id=${id}`);
    const r = await fetchPage(`/video/${id}`, 120000, '/videos/new');
    if (r.status === 404 || !r.text) return { list: [] };
    const html = r.text;
    const origin = r.origin || activeOrigin;

    const ld = extractJsonLd(html).find((x) => x && (x['@type'] === 'VideoObject' || x.uploadDate || x.duration)) || {};
    const h1M = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const titleFromTag = titleM ? cleanText(titleM[1]).replace(/\s*-\s*(?:FC2\s*)?小黄书.*$/i, '').trim() : '';
    const name = cleanText(ld.name || (h1M ? h1M[1] : '') || titleFromTag || `视频 ${id}`);

    let poster = '';
    const vpM = html.match(/<div[^>]*id="video-player"[^>]*>/i);
    let masterPath = '';
    if (vpM) {
      const posterM = vpM[0].match(/\bdata-poster="([^"]+)"/i);
      const srcM = vpM[0].match(/\bdata-src="([^"]+)"/i);
      if (posterM) poster = posterM[1];
      if (srcM) masterPath = srcM[1];
    }
    if (!poster) poster = ld.thumbnailUrl || `https://r2.xchina.download/cover/${id}.webp`;
    let masterUrl = masterPath ? absUrl(masterPath, origin) : `${origin}/hls/${id}/master.m3u8`;
    // m3u8 域名跟随实际提供页面的源站（镜像站同样提供 /hls/），主域被阻断时仍可播放
    try {
      const mu = new URL(masterUrl);
      const ou = new URL(origin);
      if (isSiteHost(mu.hostname) && mu.hostname !== ou.hostname) masterUrl = ou.origin + mu.pathname + mu.search;
    } catch (_) {}

    const descMeta = html.match(/<meta\s+name="description"\s+content="([^"]*)"/i) || html.match(/<meta\s+content="([^"]*)"\s+name="description"/i);
    const content = cleanText((descMeta && descMeta[1]) || ld.description || name);
    const uploadDate = String(ld.uploadDate || '').slice(0, 10) || (content.match(/\d{4}-\d{2}-\d{2}/) || [''])[0];
    const durText = isoDurationToText(ld.duration) || (content.match(/时长\s*(\d{1,3}:\d{2}(?::\d{2})?)/) || ['', ''])[1];
    const tags = [];
    const cleanForTags = html.replace(/<script[\s\S]*?<\/script>/gi, '');
    for (const lm of cleanForTags.matchAll(/<a[^>]+href="(?:https?:\/\/[^"/]+)?\/(?:video-category|video-series|video-tag)\/[^"]+"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const t = cleanText(lm[1]);
      if (t && t.length < 20 && !tags.includes(t)) tags.push(t);
    }

    const flag = 'xChina高清';
    const episodes = [{ name: '正片', playId: masterUrl }];
    const vod = {
      vod_id: id,
      vod_name: name,
      vod_pic: absUrl(poster, origin),
      vod_remarks: durText || '',
      vod_year: uploadDate ? uploadDate.slice(0, 4) : '',
      vod_time: uploadDate,
      vod_content: content,
      vod_class: tags.slice(0, 6).join(' / '),
      vod_play_from: flag,
      vod_play_sources: [{ name: flag, episodes }],
      vod_play_url: episodes.map((e) => `${e.name}$${e.playId}`).join('#'),
      vod_total: episodes.length,
      vod_status: 1,
      type_id: 'video',
      type_name: '小黄书',
    };
    emitLog('info', `detail 返回 name=${name.slice(0, 40)} m3u8=${masterUrl}`);
    return { list: [vod] };
  } catch (e) {
    emitLog('error', `detail 异常 id=${id}: ${e.message}`);
    return { list: [] };
  }
}

// ---------- 本地轻量中转（仅代理 m3u8 与 KEY / 非 CORS 分片；TS 主分片 CDN 直连） ----------

const b64url = (v) => Buffer.from(String(v), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (v) => {
  try { return Buffer.from(String(v || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').trim(); } catch (_) { return ''; }
};

let relayPromise = null;
let relayServer = null;
let relayActualPort = 0;
const relayKeyCache = new Map();

function detectLanIp() {
  try {
    const nets = os.networkInterfaces() || {};
    for (const name of Object.keys(nets)) {
      for (const n of nets[name] || []) {
        if (n && n.family === 'IPv4' && !n.internal) return n.address;
      }
    }
  } catch (_) {}
  return '127.0.0.1';
}

function relayBaseFor(context, port) {
  if (RELAY_PUBLIC_BASE) return RELAY_PUBLIC_BASE;
  const p = port || relayActualPort || RELAY_PORT_DEFAULT;
  let hostname = '';
  if (context && context.baseURL) {
    try { hostname = new URL(context.baseURL).hostname; } catch (_) {}
  }
  const h = (context && context.headers) || {};
  if (!hostname || hostname === 'localhost' || hostname === '127.0.0.1') {
    const hostHdr = String(h['x-forwarded-host'] || h.host || h.Host || '').split(',')[0].trim();
    if (hostHdr) hostname = hostHdr.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1');
  }
  if (!hostname || hostname === 'localhost') hostname = detectLanIp();
  if (hostname === '0.0.0.0' || hostname === '127.0.0.1') hostname = detectLanIp();
  return `http://${hostname.includes(':') ? '[' + hostname + ']' : hostname}:${p}`;
}

function normalizeUpstreamLines(text, baseUrl) {
  // 去掉空行，保留所有标签与原顺序
  return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

function rewritePlaylist(text, upstreamUrl, relayBase) {
  const baseUrl = new URL(upstreamUrl).href;
  const lines = normalizeUpstreamLines(text, baseUrl);
  const hasExtinf = /#EXTINF:/i.test(text);
  const out = [];
  for (const line of lines) {
    if (line.startsWith('#EXT-X-KEY') || line.startsWith('#EXT-X-MAP') || line.startsWith('#EXT-X-MEDIA:')) {
      let l = line.replace(/URI="([^"]+)"/g, (full, uri) => {
        const abs = absUrl(uri, baseUrl);
        if (!abs) return full;
        if (/^#EXT-X-MEDIA:/i.test(line)) return `URI="${relayBase}/xchina/m3u8?u=${b64url(abs)}"`;
        return `URI="${relayBase}/xchina/key?u=${b64url(abs)}"`;
      });
      // 上游已显式给 IV；若个别清单缺 IV，仅对 KEY 补全序号不便，这里保持原样（实测上游都有 IV=0x...）
      out.push(l);
      continue;
    }
    if (line.startsWith('#')) {
      out.push(line);
      continue;
    }
    const abs = absUrl(line, baseUrl);
    if (!abs) continue;
    if (!hasExtinf || /\.m3u8(?:\?|$)/i.test(abs)) {
      out.push(`${relayBase}/xchina/m3u8?u=${b64url(abs)}`);
    } else {
      try {
        const su = new URL(abs);
        if (isSiteHost(su.hostname) && !su.hostname.startsWith('cdn.')) {
          out.push(`${relayBase}/xchina/seg?u=${b64url(abs)}`);
        } else {
          // TS 在 cdn.xchina.download 上 ACAO:*，直接给绝对地址直连，速度快且不占中转带宽
          out.push(abs);
        }
      } catch (_) {
        out.push(abs);
      }
    }
  }
  return out.join('\n') + '\n';
}

async function fetchHlsBuffer(url, preferPlayerUa) {
  const timeout = 15000;
  // 策略 A：HTTP/1.1 + ExoPlayer UA（上游 KEY 与 m3u8 对 Exo UA 的 H1 全放行）
  if (preferPlayerUa) {
    try {
      const r = await h1Fetch(url, { 'User-Agent': PLAYER_UA, 'Accept': '*/*' }, timeout, 4, true);
      const bodyTextHead = r.buffer.slice(0, 16).toString('latin1');
      if (r.status === 200 && r.buffer.length > 0 && !bodyTextHead.startsWith('<!DOCTYPE')) return r.buffer;
    } catch (_) {}
  }
  // 策略 B：HTTP/2 + 浏览器 UA（H2 下 KEY Chrome UA 也 200）
  try {
    let targetOrigin = 'https://xchina.co';
    try { targetOrigin = new URL(url).origin; } catch (_) {}
    const r = await h2Fetch(url, {
      'user-agent': USER_AGENT,
      'accept': '*/*',
      'accept-language': 'zh-CN,zh;q=0.9',
      'origin': targetOrigin,
      'sec-fetch-dest': 'empty',
      'sec-fetch-mode': 'cors',
      'sec-fetch-site': 'same-origin',
      'referer': targetOrigin + '/',
    }, timeout, 4);
    if (r.status === 200 && r.buffer.length > 0) return r.buffer;
  } catch (_) {}
  // 策略 C：HTTP/1.1 + 浏览器 UA（兜底 m3u8）
  const r1 = await h1Fetch(url, { 'User-Agent': USER_AGENT, 'Accept': '*/*' }, timeout, 4, true);
  return r1.buffer;
}

function setCorsHeaders(res, contentType, extra) {
  const h = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Expose-Headers': '*',
    'Content-Type': contentType || 'application/octet-stream',
    'Cache-Control': 'no-store',
  };
  if (extra) Object.assign(h, extra);
  try { res.writeHead(200, h); } catch (_) {}
}

async function handleRelayRequest(req, res) {
  if (req.method === 'OPTIONS') {
    try {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Max-Age': '86400',
      });
      res.end();
    } catch (_) {}
    return;
  }
  let u;
  try { u = new URL(req.url || '/', 'http://127.0.0.1'); } catch (_) { u = { pathname: '/' }; }
  const q = new URLSearchParams((u.pathname.includes('?') ? '' : String(req.url || '').split('?')[1]) || '');
  try {
    if (u.pathname === '/xchina/health') {
      setCorsHeaders(res, 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: true, port: relayActualPort }));
      return;
    }
    if (u.pathname === '/xchina/m3u8') {
      const target = fromB64url(q.get('u'));
      if (!target || !/^https?:\/\//i.test(target)) {
        res.writeHead(400, { 'Access-Control-Allow-Origin': '*' });
        res.end('bad u');
        return;
      }
      const buf = await fetchHlsBuffer(target, true);
      const txt = buf.toString('utf8');
      if (!txt.includes('#EXTM3U')) {
        emitLog('warn', `中转 m3u8 非清单 target=${target.slice(0, 80)} len=${buf.length}`);
        res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
        res.end('not m3u8');
        return;
      }
      const relayBase = `http://${req.headers.host || ('127.0.0.1:' + relayActualPort)}`;
      // 若客户端是通过我们直接访问中转，Host 头就是客户端可达地址，直接用它构造子链 KEY 最稳
      const out = rewritePlaylist(txt, target, relayBase);
      setCorsHeaders(res, 'application/vnd.apple.mpegurl; charset=utf-8');
      res.end(out);
      return;
    }
    if (u.pathname === '/xchina/key' || u.pathname === '/xchina/seg') {
      const target = fromB64url(q.get('u'));
      if (!target || !/^https?:\/\//i.test(target)) {
        res.writeHead(400, { 'Access-Control-Allow-Origin': '*' });
        res.end('bad u');
        return;
      }
      if (u.pathname === '/xchina/key' && relayKeyCache.has(target)) {
        setCorsHeaders(res, 'application/octet-stream', { 'Cache-Control': 'public, max-age=3600' });
        res.end(relayKeyCache.get(target));
        return;
      }
      const buf = await fetchHlsBuffer(target, true);
      if (u.pathname === '/xchina/key' && buf && buf.length >= 16 && buf.length <= 64) {
        if (relayKeyCache.size > 128) relayKeyCache.clear();
        relayKeyCache.set(target, buf);
      }
      setCorsHeaders(res, u.pathname === '/xchina/key' ? 'application/octet-stream' : 'video/mp2t');
      res.end(buf);
      return;
    }
    res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
    res.end('not found');
  } catch (e) {
    emitLog('error', `中转请求异常 ${u.pathname}: ${e.message}`);
    try { res.writeHead(502, { 'Access-Control-Allow-Origin': '*' }); res.end('relay error'); } catch (_) {}
  }
}

function startRelayServer() {
  if (relayPromise) return relayPromise;
  relayPromise = new Promise((resolve) => {
    let server;
    try {
      server = http.createServer((req, res) => {
        handleRelayRequest(req, res).catch(() => {
          try { res.writeHead(502, { 'Access-Control-Allow-Origin': '*' }); res.end('error'); } catch (_) {}
        });
      });
    } catch (e) {
      relayPromise = null;
      return resolve(null);
    }
    let retriedPort = false;
    server.on('error', (err) => {
      if (!retriedPort) {
        retriedPort = true;
        emitLog('warn', `中转端口 ${RELAY_PORT_DEFAULT} 不可用(${err.code || err.message})，改用系统空闲端口`);
        try { server.listen(0, '0.0.0.0'); } catch (_) { relayPromise = null; resolve(null); }
      } else {
        relayPromise = null;
        try { resolve(null); } catch (_) {}
      }
    });
    server.on('listening', () => {
      const addr = server.address();
      relayActualPort = (addr && typeof addr === 'object' && addr.port) || RELAY_PORT_DEFAULT;
      relayServer = server;
      // 若进程稍后无需保活也不要阻塞退出（unref 不影响外部容器常驻，同时防止测试脚本卡死）
      try { if (typeof server.unref === 'function') server.unref(); } catch (_) {}
      emitLog('info', `中转服务已启动 port=${relayActualPort}`);
      resolve(server);
    });
    try { server.listen(RELAY_PORT_DEFAULT, '0.0.0.0'); } catch (_) { relayPromise = null; resolve(null); }
  });
  return relayPromise;
}

function relayPlaylistUrl(masterUrl, context, port) {
  return `${relayBaseFor(context, port)}/xchina/m3u8?u=${b64url(masterUrl)}`;
}

async function play(params, context) {
  const p = params || {};
  const ctx = context || {};
  const flag = p.flag || 'xChina高清';
  let playId = String(p.playId || p.play_id || p.url || p.id || '').trim();
  let masterUrl = '';

  try {
    const mVideo = playId.match(/\/video\/([0-9a-f]{10,20})/i) || (/^[0-9a-f]{10,20}$/i.test(playId) ? [playId, playId] : null);
    if (mVideo) {
      masterUrl = `${activeOrigin}/hls/${mVideo[1]}/master.m3u8`;
    } else if (/^https?:\/\//i.test(playId)) {
      masterUrl = playId;
    } else if (playId.startsWith('/')) {
      masterUrl = absUrl(playId, activeOrigin);
    }
    // 站点域名的 m3u8 统一改写到当前可用源站
    try {
      const mu = new URL(masterUrl);
      const au = new URL(activeOrigin);
      if (isSiteHost(mu.hostname) && mu.hostname !== au.hostname) masterUrl = au.origin + mu.pathname + mu.search;
    } catch (_) {}

    emitLog('info', `play 开始 playId=${playId.slice(0, 100)} masterUrl=${masterUrl.slice(0, 100)} from=${ctx.from || 'web'}`);

    if (!masterUrl) return { parse: 0, jx: 0, url: '', urls: [], flag, header: {} };

    // 非 m3u8 直链兜底交嗅探
    if (!/\.m3u8(?:\?|$)/i.test(masterUrl)) {
      try {
        if (OmniBox.sniffVideo) {
          const sniffed = await OmniBox.sniffVideo(masterUrl, { 'User-Agent': USER_AGENT });
          const su = typeof sniffed === 'string' ? sniffed : (sniffed && (sniffed.url || (sniffed.data && sniffed.data.url)));
          if (su && /^https?:\/\//i.test(su)) {
            return { parse: 0, jx: 0, url: su, urls: [{ name: flag, url: su }], flag, header: {} };
          }
        }
      } catch (_) {}
      return { parse: 1, jx: 1, url: masterUrl, urls: [{ name: flag, url: masterUrl }], flag, header: {} };
    }

    const from = String(ctx.from || 'web').toLowerCase();
    const clientUa = String((ctx.headers && (ctx.headers['user-agent'] || ctx.headers['User-Agent'])) || ctx.userAgent || '');
    const nativeClient = ['tvbox', 'uz', 'catvod', 'emby'].includes(from) ||
      /exoplayer|applecoremedia|vlc|mpv|nplayer|ksplayer|avplayer|dplayer-native/i.test(clientUa);

    let useRelay = false;
    if (RELAY_OPT === 'force' || RELAY_OPT === 'always' || RELAY_OPT === '2') useRelay = true;
    else if (RELAY_OPT !== '0' && RELAY_OPT !== 'off' && RELAY_OPT !== 'false' && RELAY_OPT !== 'never') {
      useRelay = !nativeClient; // 默认网页端（CORS + KEY H1 Chrome UA 403）走本地中转
    }

    const directEntry = { name: '源站直链(原生推荐)', url: masterUrl };
    if (useRelay) {
      const srv = await startRelayServer();
      if (srv) {
        const port = relayActualPort || RELAY_PORT_DEFAULT;
        // 中转服务自检，确保端口真实可通
        let healthy = false;
        try {
          const chk = await new Promise((res) => {
            const r = http.get(`http://127.0.0.1:${port}/xchina/health`, { timeout: 1500 }, (rs) => {
              rs.resume();
              res(rs.statusCode === 200);
            });
            r.on('error', () => res(false));
            r.on('timeout', () => { r.destroy(); res(false); });
          });
          healthy = Boolean(chk);
        } catch (_) {}
        if (healthy) {
          const relayUrl = relayPlaylistUrl(masterUrl, ctx, port);
          emitLog('info', `play 走本地中转 url=${relayUrl.slice(0, 110)}`);
          const urls = [ { name: '跨域中转(网页推荐)', url: relayUrl }, directEntry ];
          return { parse: 0, jx: 0, url: relayUrl, urls, flag, header: {} };
        }
      }
      emitLog('warn', '本地中转不可用，回退源站直链');
    }

    emitLog('info', 'play 返回源站 m3u8 直链（无 header 直连）');
    return {
      parse: 0,
      jx: 0,
      url: masterUrl,
      urls: [ { name: '源站直链(原生推荐)', url: masterUrl } ],
      flag,
      header: {},
    };
  } catch (e) {
    emitLog('error', `play 异常: ${e.message}`);
    return { parse: 0, jx: 0, url: masterUrl || playId, urls: masterUrl ? [{ name: flag, url: masterUrl }] : [], flag, header: {} };
  }
}

const exported = { home, category, detail, search, play };
module.exports = exported;
runner.run(exported);
