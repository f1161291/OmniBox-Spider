// @name 91Pinse
// @version 1.0.2
// @author omnibox-spider
// @description 91pinse.com 采集源：最新/热门/榜单列表、搜索、详情、播放（POST playback 接口取 m3u8 直链，parse=0）。站点有 Cloudflare，机房 IP 会被 TLS 重置，宿主（家宽）通常可达；可选 FlareSolverr 兜底。列表/详情解析兼容站点两版卡片模板。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/91Pinse.js
// @dependencies cheerio
//
// 环境变量（全部可选）：
//   PINSE_HOST              站点根，默认 https://91pinse.com
//   PINSE_UA                User-Agent
//   PINSE_TIMEOUT           单请求超时毫秒，默认 20000
//   PINSE_CACHE_TTL         页面缓存秒数，默认 300（0 关闭）
//   PINSE_COOKIE            站点 Cookie（如 cf_clearance 或登录态）
//   PINSE_FLARESOLVERR_URL  FlareSolverr 地址，如 http://127.0.0.1:8191
//   PINSE_DEBUG             1 打印详细日志
//
// 站点事实（2026-12-18，据 Just-Spider/SpiderFor91 的 91Pinse.py 与 TVBox drpy 配置整理；
// 开发环境出口 IP 被 91pinse.com 的 Cloudflare Edge IP Restricted 直接 TLS 重置，未能在真网实测）：
//   - 列表：/v/（最新）、/v/hot/（热门）；分页 ?page=N；
//     榜单 /rank/current-hot、/rank/month-hot、/rank/month-favorite、/rank/recently-featured；
//     排序 ?sort=last|hot|view|like
//   - 搜索：/v/search?keyword={kw}（+ &page=N）
//   - 详情：/v/{id}，页面脚本里有 playbackApiUrl = '...'（没有则用 /api/videos/{id}/playback）
//   - 播放：POST playbackApiUrl（头 Origin + X-Requested-With: XMLHttpRequest + Accept: application/json），
//     响应 JSON 里 data.url / fallback_url / media_url / src（或 data.streams.main）为 m3u8 直链
//   - 卡片有两版模板（站点前端改版过）：
//       A) <article class="video-card"> + .video-card-title / .video-duration / .video-card-author
//       B) .grid.grid-cols-1 下的 .rounded-lg（img alt 当标题、.text-xs 作时长）
//     parseCards 两版都试，最后退化为按 /v/{id} 锚点扫描。
//   - 作者页 /v/author/{name}?page=N；多语言前缀 /en|/vi|/th|/ko 的 /v/{id} 同结构。
//
// v1.0.1：详情页标题与列表（主页）标题同步——home/category/search 解析出卡片时把 id→标题写入缓存
//   （pinse:v1:title:{id}，TTL 7 天），detail 优先用缓存标题，没有才回退页面 og:title / h1 / title。
//   （站点详情页 og:title 与列表卡片标题不一致时，保证详情页显示与主页一致。）
// v1.0.2：详情页封面同步主页——列表解析时另存 id→vod_pic（pinse:v1:pic:{id}，TTL 7 天）；
//   detail 的 og:image 缺失时用该缓存封面兜底（站点详情页没有 og:image 时宿主详情页无封面）。
//   日志 pic=og|list|n 标明封面来源。
//
// stdout 纪律：宿主通过 stdout 读 handler 返回的 JSON，本脚本绝不向 stdout 写日志。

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
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }
let cheerio = null;
try { cheerio = require('cheerio'); } catch (_) { cheerio = null; }

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const crypto = require('crypto');

const SCRIPT_VERSION = '1.0.2';
const PREFIX = '[91pinse]';

function normalizeHost(v) {
  let s = String(v || '').trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { return new URL(s).origin; } catch (_) { return ''; }
}

const HOST = normalizeHost(process.env.PINSE_HOST || process.env.SITE_API || 'https://91pinse.com') || 'https://91pinse.com';
const UA = String(process.env.PINSE_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(3000, parseInt(process.env.PINSE_TIMEOUT || '20000', 10) || 20000);
const CACHE_TTL = (() => {
  const raw = String(process.env.PINSE_CACHE_TTL == null ? '' : process.env.PINSE_CACHE_TTL).trim();
  if (raw === '') return 300;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 300;
})();
const COOKIE = String(process.env.PINSE_COOKIE || process.env.SITE_COOKIE || '').trim();
const FLARE_URL = String(process.env.PINSE_FLARESOLVERR_URL || process.env.FLARESOLVERR_URL || '')
  .trim().replace(/\/+$/, '').replace(/\/v1$/, '');
const DEBUG = String(process.env.PINSE_DEBUG || '') === '1';

const HOME_TTL = CACHE_TTL;
const CATEGORY_TTL = Math.max(0, Math.round(CACHE_TTL * 0.8));
const SEARCH_TTL = Math.max(0, Math.round(CACHE_TTL * 0.8));
const DETAIL_TTL = Math.max(0, Math.min(CACHE_TTL, 120));

// ---------- 日志（OmniBox.log + stderr 双写，禁止 stdout） ----------
async function log(level, message) {
  const line = `${PREFIX} ${message}`;
  try { process.stderr.write(`[${level}] ${line}\n`); } catch (_) {}
  if (OmniBox && typeof OmniBox.log === 'function') {
    try { Promise.resolve(OmniBox.log(level, line)).catch(() => {}); } catch (_) {}
  }
}

// ---------- 小工具 ----------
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
function isMediaUrl(u) {
  return /\.(m3u8|mp4|webm|mkv|flv)(\?|#|$)/i.test(String(u || ''));
}
function decodeJsUrl(v) {
  return String(v || '').replace(/\\u0026/gi, '&').replace(/\\\//g, '/');
}
function toPage(params) {
  const p = parseInt((params && (params.page || params.pg)) || '1', 10);
  return Number.isFinite(p) && p > 0 ? p : 1;
}
function stripSiteSuffix(t) {
  return String(t || '')
    .replace(/\s*[-–—|]\s*91PinSe\s*$/i, '')
    .replace(/\s*[-–—|]\s*91pinse\.com\s*$/i, '')
    .trim();
}

// ---------- 缓存 ----------
const CACHE_PREFIX = 'pinse:v1:';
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

// 列表（主页/分类/搜索）标题缓存：详情页优先用列表标题，保证与主页一致
const TITLE_PREFIX = CACHE_PREFIX + 'title:';
const TITLE_TTL = 7 * 24 * 3600;
async function getListTitle(id) {
  if (!id) return '';
  try { return cleanText(await cacheGet(TITLE_PREFIX + id)); } catch (_) { return ''; }
}
async function setListTitle(id, title) {
  if (!id || !title) return;
  try { await cacheSet(TITLE_PREFIX + id, String(title), TITLE_TTL); } catch (_) {}
}
async function rememberTitles(list) {
  if (!Array.isArray(list) || !list.length) return;
  for (const it of list) {
    if (it && it.vod_id && it.vod_name) await setListTitle(it.vod_id, it.vod_name);
  }
}

// 列表（主页/分类/搜索）封面缓存：详情页 og:image 缺失时用列表卡片封面兜底
// （用户报「标题对了，主页有封面，详情页不显示封面」）
const PIC_PREFIX = CACHE_PREFIX + 'pic:';
const PIC_TTL = 7 * 24 * 3600;
async function getListPic(id) {
  if (!id) return '';
  try { return await cacheGet(PIC_PREFIX + id); } catch (_) { return ''; }
}
async function setListPic(id, pic) {
  if (!id || !pic) return;
  try { await cacheSet(PIC_PREFIX + id, String(pic), PIC_TTL); } catch (_) {}
}
async function rememberPics(list) {
  if (!Array.isArray(list) || !list.length) return;
  for (const it of list) {
    if (it && it.vod_id && it.vod_pic) await setListPic(it.vod_id, it.vod_pic);
  }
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

async function flareGet(urlStr) {
  if (!FLARE_URL) return null;
  try {
    const payload = JSON.stringify({ cmd: 'request.get', url: urlStr, maxTimeout: 45000 });
    const r = await httpRequest(`${FLARE_URL}/v1`, {
      method: 'POST',
      timeout: 60000,
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: payload,
    });
    let j = null;
    try { j = JSON.parse(r.body); } catch (_) {}
    if (!j || j.status !== 'ok' || !j.solution) {
      await log('warn', `[flare] 失败 status=${j && j.status} msg=${j && j.message}`);
      return null;
    }
    const sol = j.solution;
    return { statusCode: Number(sol.status || 200), headers: sol.headers || {}, body: String(sol.response || '') };
  } catch (e) {
    await log('warn', `[flare] 异常 ${(e && e.message) || e}`);
    return null;
  }
}

function isBlockedHtml(html, status) {
  const s = String(html == null ? '' : html);
  if (!s.trim()) return true;
  if (/Just a moment|cf-chl-|challenge-platform|Attention Required|Verify you are human|Enable JavaScript and cookies/i.test(s)) return true;
  const st = Number(status || 0);
  if (st === 403 || st === 503 || st === 429) return true;
  return false;
}
function usableResponse(res) {
  return !!res && res.statusCode >= 200 && res.statusCode < 400 && !isBlockedHtml(res.body, res.statusCode);
}

// 统一取文本：原生 https（可带任意头/方法）→ 宿主 OmniBox.request → FlareSolverr（可选）。
async function getText(urlStr, opts) {
  opts = opts || {};
  const channels = [{ name: 'native', fn: () => httpRequest(urlStr, opts) }];
  if (OmniBox && typeof OmniBox.request === 'function') channels.push({ name: 'sdk', fn: () => sdkRequest(urlStr, opts) });
  if (FLARE_URL) channels.push({ name: 'flare', fn: () => flareGet(urlStr) });

  let best = null;
  for (const ch of channels) {
    try {
      const r = await ch.fn();
      if (!r) continue;
      r._via = ch.name;
      if (usableResponse(r)) return r;
      if (!best) best = r;
      await log('info', `[net] ${ch.name} 不可用 status=${r.statusCode} len=${(r.body || '').length}`);
    } catch (e) {
      await log('info', `[net] ${ch.name} 异常: ${(e && e.message) || e}`);
    }
  }
  if (best) return best;
  throw new Error(`请求失败: ${urlStr}`);
}

async function fetchPage(pathOrUrl, ttl) {
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : HOST + (String(pathOrUrl).startsWith('/') ? '' : '/') + pathOrUrl;
  const key = CACHE_PREFIX + md5(url);
  if (ttl > 0) {
    const c = await cacheGet(key);
    if (c) {
      try {
        const o = JSON.parse(c);
        if (o && typeof o.body === 'string') return { statusCode: o.statusCode || 200, body: o.body, headers: o.headers || {}, _cached: true };
      } catch (_) {}
    }
  }
  const res = await getText(url, {});
  if (ttl > 0 && res.statusCode === 200 && !isBlockedHtml(res.body, res.statusCode)) {
    await cacheSet(key, JSON.stringify({ statusCode: res.statusCode, body: res.body, headers: res.headers || {} }), ttl);
  }
  if (DEBUG) await log('info', `[fetch] ${url} status=${res.statusCode} len=${(res.body || '').length} via=${res._via || '-'}`);
  return res;
}

// ---------- HTML 解析 ----------
const CARD_RE = /\/v\/(\d+)(?:[/?#]|$)/;
function idFromHref(href) {
  const m = String(href || '').match(CARD_RE);
  return m ? m[1] : '';
}
function pickImgSrc($, $img) {
  if (!$img || !$img.length) return '';
  for (const attr of ['data-original', 'data-lazy-src', 'data-src', 'data-url', 'x-image-loader-url', 'src']) {
    const v = String($img.attr(attr) || '').trim();
    if (v && !/^data:/i.test(v)) return v;
  }
  return '';
}
function pickBgImage($, $box) {
  const style = String($box.attr('style') || '') + ' ' + String($box.find('[style*="background-image"]').first().attr('style') || '');
  const m = style.match(/url\((['"]?)([^)'"]+)\1\)/i);
  if (m && m[2] && !/^data:/i.test(m[2])) return m[2];
  return '';
}
function parseDuration($, $box) {
  let dur = cleanText($box.find('.video-duration, [class*="duration"]').first().text());
  if (!dur) dur = cleanText($box.find('.text-xs').first().text());
  const m = cleanText($box.text()).match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/) || dur.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/);
  return m ? m[0] : '';
}

function parseCardsRegex(html) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']*\/v\/(\d+)[^"']*)["'][^>]*>([\s\S]{0,1500}?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const id = m[2];
    if (seen.has(id)) continue;
    seen.add(id);
    const inner = m[3] || '';
    const tag = (inner.match(/<img\b[^>]*>/i) || [''])[0];
    const attr = (name) => {
      const mm = tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
      return mm ? decodeHTML(mm[1]) : '';
    };
    let title = attr('alt') || attr('title') || cleanText(inner) || '';
    title = stripSiteSuffix(cleanText(title));
    if (!title) continue;
    const pic = attr('data-original') || attr('data-lazy-src') || attr('data-src') || attr('src') || '';
    const dm = cleanText(inner).match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/);
    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: absUrl(pic, HOST),
      vod_remarks: dm ? dm[0] : '高清',
      vod_tag: 'video',
    });
  }
  return out;
}

function parseCards(html) {
  const src = String(html || '');
  if (!src) return [];

  if (!cheerio) return parseCardsRegex(src);
  let $;
  try { $ = cheerio.load(src); } catch (_) { return parseCardsRegex(src); }

  const out = [];
  const seen = new Set();

  const pushBox = ($box, $anchor) => {
    let href = $anchor && $anchor.length ? String($anchor.attr('href') || '') : '';
    let id = idFromHref(href);
    if (!id) {
      const $a = $box.find('a[href]').filter((_, n) => !!idFromHref($(n).attr('href'))).first();
      if ($a.length) { $anchor = $a; id = idFromHref($a.attr('href')); }
    }
    if (!id || seen.has(id)) return;

    const $img = $box.find('img').first();
    let title = cleanText($box.find('.video-card-title').first().text());
    if (!title) title = cleanText($img.attr('alt') || '');
    if (!title && $anchor) title = cleanText($anchor.attr('title') || $anchor.attr('aria-label') || $anchor.text() || '');
    title = stripSiteSuffix(cleanText(title));
    if (!title) return;

    seen.add(id);
    let pic = pickImgSrc($, $img);
    if (!pic) pic = pickBgImage($, $box);

    const dur = parseDuration($, $box);
    let author = cleanText($box.find('.video-card-author').first().text());
    if (!author) author = cleanText($box.find('a[href*="/v/author/"]').first().text());
    const remarks = [dur, author].filter(Boolean).join(' · ') || '高清';

    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: absUrl(pic, HOST),
      vod_remarks: remarks,
      vod_tag: 'video',
    });
  };

  // 模板 A：<article class="video-card">
  $('article.video-card').each((_, el) => {
    const $box = $(el);
    const $a = $box.find('a[href]').filter((__, n) => !!idFromHref($(n).attr('href'))).first();
    pushBox($box, $a);
  });

  // 模板 B：.grid.grid-cols-1 下的 .rounded-lg（drpy 配置）
  if (!out.length) {
    $('.grid .rounded-lg, .rounded-lg').each((_, el) => {
      const $box = $(el);
      const $a = $box.find('a[href]').filter((__, n) => !!idFromHref($(n).attr('href'))).first();
      if ($a.length) pushBox($box, $a);
    });
  }

  // 兜底：所有指向 /v/{id} 的锚点
  if (!out.length) {
    $('a[href]').each((_, el) => {
      const $a = $(el);
      if (!idFromHref($a.attr('href'))) return;
      const $box = $a.closest('article, .video-card, .rounded-lg, li, .grid > div');
      pushBox($box.length ? $box : $a.parent(), $a);
    });
  }

  return out;
}

function parsePageCount(html) {
  const s = String(html || '');
  let max = 1;
  const re = /[?&]page=(\d+)/g;
  let m;
  while ((m = re.exec(s))) {
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n > max && n < 1000000) max = n;
  }
  const m2 = s.match(/共\s*(\d+)\s*页/);
  if (m2) max = Math.max(max, parseInt(m2[1], 10) || 1);
  return max;
}

function metaContent(html, key) {
  const s = String(html || '');
  const re = new RegExp(`<meta\\b[^>]*(?:property|name|itemprop)\\s*=\\s*["']${key}["'][^>]*>`, 'i');
  const tag = (s.match(re) || [''])[0];
  if (!tag) return '';
  const c = tag.match(/content\s*=\s*["']([^"']*)["']/i);
  return c ? decodeHTML(c[1]) : '';
}

function firstTagText(html, tag) {
  const m = String(html || '').match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? cleanText(m[1]) : '';
}

function extractPlaybackApi(html) {
  const m = String(html || '').match(/playbackApiUrl\s*=\s*['"]([^'"]+)['"]/);
  return m ? decodeJsUrl(decodeHTML(m[1]).trim()) : '';
}

// ---------- 播放接口 ----------
const MEDIA_KEYS = ['url', 'fallback_url', 'media_url', 'src', 'main', 'hevc', 'mp4', 'm3u8', 'play_url', 'playurl', 'video_url', 'videourl'];

function findMediaUrl(json) {
  const seen = new Set();
  const stack = [json];
  let loose = '';
  while (stack.length) {
    const cur = stack.shift();
    if (!cur || typeof cur !== 'object') continue;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const k of Object.keys(cur)) {
      const v = cur[k];
      if (typeof v === 'string') {
        const val = decodeJsUrl(v.trim());
        if (MEDIA_KEYS.includes(k.toLowerCase()) && isMediaUrl(val)) return val;
        if (!loose && /^https?:\/\//i.test(val) && isMediaUrl(val)) loose = val;
      } else if (v && typeof v === 'object') {
        stack.push(v);
      }
    }
  }
  return loose;
}

async function postPlayback(apiUrl, refererPath) {
  const headers = {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    'Origin': HOST,
    'Referer': `${HOST}${refererPath || '/'}`,
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (COOKIE) headers['Cookie'] = COOKIE;
  const r = await getText(apiUrl, { method: 'POST', headers, body: '{}' });
  if (r.statusCode < 200 || r.statusCode >= 300) throw new Error(`playback HTTP ${r.statusCode}`);
  let data = null;
  try { data = JSON.parse(r.body); } catch (_) { throw new Error('playback 返回非 JSON'); }
  const media = findMediaUrl(data);
  if (!media) throw new Error('playback 响应中未找到媒体地址');
  return media;
}

// ---------- playId 编解码（兼容旧编码 playId） ----------
function encodePlayId(obj) {
  const b64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return 'pinse_' + b64;
}
function decodePlayId(raw) {
  const s = String(raw || '');
  if (!/^pinse_/.test(s)) return null;
  try {
    let body = s.slice(6).replace(/-/g, '+').replace(/_/g, '/');
    while (body.length % 4) body += '=';
    const o = JSON.parse(Buffer.from(body, 'base64').toString('utf8'));
    return o && typeof o === 'object' ? o : null;
  } catch (_) { return null; }
}
function extractId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const mv = s.match(/\/v\/(\d+)(?:[/?#]|$)/);
  if (mv) return mv[1];
  if (/^\d+$/.test(s)) return s;
  const md = s.match(/(\d{2,})/);
  return md ? md[1] : '';
}

// ---------- 分类 ----------
const CATEGORIES = [
  { type_id: 'v', type_name: '最新视频' },
  { type_id: 'v-hot', type_name: '热门视频' },
  { type_id: 'rank-current-hot', type_name: '当前最热' },
  { type_id: 'rank-month-hot', type_name: '本月最热' },
  { type_id: 'rank-month-favorite', type_name: '本月收藏' },
  { type_id: 'rank-recently-featured', type_name: '最近加精' },
];

function buildFilters() {
  const sorts = [
    { name: '最新', value: 'last' },
    { name: '最热', value: 'hot' },
    { name: '最多播放', value: 'view' },
    { name: '最多收藏', value: 'like' },
  ];
  const f = {};
  for (const c of CATEGORIES) f[c.type_id] = [];
  f['v'] = [{ key: 'sort', name: '排序', init: 'last', value: sorts }];
  f['v-hot'] = [{ key: 'sort', name: '排序', init: 'hot', value: sorts }];
  return f;
}

function readSort(params) {
  const p = params || {};
  const src = p.filters || p.extend || p.ext || p.filter || {};
  let v = '';
  if (src && typeof src === 'object') v = src.sort != null ? src.sort : (src['排序'] != null ? src['排序'] : '');
  if (Array.isArray(v)) v = v[0] || '';
  v = String(v == null ? '' : v || p.sort || '').trim();
  return /^(last|hot|view|like)$/.test(v) ? v : '';
}

function categoryPath(catId, page, sort) {
  const id = String(catId || 'v').trim();
  let base;
  if (id === 'v' || id === 'latest' || id === '/v/') base = '/v/';
  else if (id === 'v-hot' || id === 'hot' || id === '/v/hot/') base = '/v/hot/';
  else if (/^rank-/.test(id)) base = `/rank/${id.slice(5)}`;
  else if (/^rank\//.test(id)) base = `/${id}`;
  else if (/^[a-z0-9-]+$/i.test(id)) base = `/rank/${id}`;
  else base = '/v/';
  const q = [];
  if (sort) q.push(`sort=${encodeURIComponent(sort)}`);
  if (page > 1) q.push(`page=${page}`);
  return base + (q.length ? `?${q.join('&')}` : '');
}

function pageResult(list, page, pagecount) {
  return {
    page: Number(page) || 1,
    pagecount: Math.max(1, Number(pagecount) || 1),
    total: list.length,
    limit: list.length,
    list,
  };
}
function emptyPage(page) {
  return { page: Number(page) || 1, pagecount: 1, total: 0, limit: 0, list: [] };
}

// ---------- 五个 handler ----------
async function home(params, context) {
  try {
    await log('info', `[home] 开始 v=${SCRIPT_VERSION} host=${HOST}`);
    let list = [];
    let from = '';
    for (const p of ['/v/', '/']) {
      try {
        const res = await fetchPage(p, HOME_TTL);
        const got = parseCards(res.body);
        if (got.length) { list = got; from = p; break; }
        await log('info', `[home] ${p} status=${res.statusCode} len=${(res.body || '').length} 卡片=0`);
      } catch (e) {
        await log('warn', `[home] ${p} 请求失败: ${(e && e.message) || e}`);
      }
    }
    await rememberTitles(list);
    await rememberPics(list);
    await log('info', `[home] 返回 list=${list.length} from=${from || '-'}`);
    return { class: CATEGORIES, filters: buildFilters(), list };
  } catch (e) {
    await log('error', `[home] 失败: ${(e && e.message) || e}`);
    return { class: CATEGORIES, filters: buildFilters(), list: [] };
  }
}

async function category(params, context) {
  const page = toPage(params);
  try {
    const catId = String((params && (params.categoryId || params.type_id || params.typeId || params.tid || params.id)) || 'v').trim();
    const sort = readSort(params);
    const path = categoryPath(catId, page, sort);
    await log('info', `[category] 入口 id=${catId} sort=${sort || '-'} page=${page} path=${path}`);
    const res = await fetchPage(path, CATEGORY_TTL);
    const list = parseCards(res.body);
    await rememberTitles(list);
    await rememberPics(list);
    const pc = parsePageCount(res.body);
    await log('info', `[category] 返回 path=${path} status=${res.statusCode} list=${list.length} pc=${pc}`);
    return pageResult(list, page, pc > page ? pc : Math.max(page, pc));
  } catch (e) {
    await log('error', `[category] 失败: ${(e && e.message) || e}`);
    return emptyPage(page);
  }
}

async function search(params, context) {
  const page = toPage(params);
  try {
    const kw = cleanText((params && (params.keyword || params.wd || params.q || params.word || params.search)) || '');
    if (!kw) { await log('info', '[search] 关键词为空'); return emptyPage(page); }
    const enc = encodeURIComponent(kw);
    const suffix = page > 1 ? `&page=${page}` : '';
    const candidates = [
      `/v/search?keyword=${enc}${suffix}`,
      `/search?keyword=${enc}${suffix}`,
      `/v/search?q=${enc}${suffix}`,
      `/?s=${enc}${suffix}`,
    ];
    let last = null;
    for (const path of candidates) {
      try {
        const res = await fetchPage(path, SEARCH_TTL);
        last = res;
        const list = parseCards(res.body);
        if (list.length) {
          await rememberTitles(list);
          await rememberPics(list);
          const pc = parsePageCount(res.body);
          await log('info', `[search] kw=${kw} page=${page} path=${path} list=${list.length} pc=${pc}`);
          return pageResult(list, page, pc);
        }
        await log('info', `[search] 候选 ${path} 无卡片 status=${res.statusCode} len=${(res.body || '').length}`);
      } catch (e) {
        await log('warn', `[search] 候选 ${path} 异常: ${(e && e.message) || e}`);
      }
    }
    await log('info', `[search] 无结果 kw=${kw} page=${page} status=${last && last.statusCode}`);
    return emptyPage(page);
  } catch (e) {
    await log('error', `[search] 失败: ${(e && e.message) || e}`);
    return emptyPage(page);
  }
}

function buildLegacyPlayFields(playSources) {
  const sources = Array.isArray(playSources) ? playSources : [];
  const from = [];
  const urls = [];
  for (const s of sources) {
    const name = String((s && s.name) || '默认线路').replace(/[#$]/g, ' ').trim() || '默认线路';
    const eps = Array.isArray(s && s.episodes) ? s.episodes : [];
    const items = [];
    for (let i = 0; i < eps.length; i++) {
      const ep = eps[i] || {};
      const epName = String(ep.name || `第${i + 1}集`).replace(/[#$]/g, ' ').trim() || `第${i + 1}集`;
      const pid = String(ep.playId || '').trim();
      if (pid) items.push(`${epName}$${pid}`);
    }
    if (items.length) {
      from.push(name);
      urls.push(items.join('#'));
    }
  }
  return { vod_play_from: from.join('$$$'), vod_play_url: urls.join('$$$') };
}

async function detail(params, context) {
  const id = extractId(
    (params && (params.videoId || params.video_id || params.vod_id || params.vodId || params.ids || params.id)) || ''
  );
  try {
    if (!id) { await log('info', '[detail] 无法解析 videoId'); return { list: [] }; }
    await log('info', `[detail] 入口 id=${id}`);
    let html = '';
    let status = 0;
    try {
      const res = await fetchPage(`/v/${id}`, DETAIL_TTL);
      html = res.body || '';
      status = res.statusCode;
    } catch (e) {
      await log('warn', `[detail] 页面请求失败: ${(e && e.message) || e}`);
    }

    // CF 挑战页/403 空壳页的 <title>Just a moment...</title> 不能当片名（教训 #128）
    if (isBlockedHtml(html, status)) {
      await log('warn', `[detail] 页面被拦截/空壳 status=${status} len=${(html || '').length}，忽略 HTML 解析`);
      html = '';
    }

    let title = metaContent(html, 'og:title') || firstTagText(html, 'h1') || firstTagText(html, 'title');
    title = stripSiteSuffix(cleanText(title));
    // 详情页标题同步主页（列表）标题：列表解析时缓存了 id→vod_name，优先用；
    // 没有缓存（直接打开详情等）才回退页面 og:title/h1，最后兜底 `91Pinse {id}`。
    let listTitle = '';
    try { listTitle = await getListTitle(id); } catch (_) {}
    if (!listTitle && title) {
      // 页面标题先回填，后续同 id 进列表解析时会被列表标题覆盖
      await setListTitle(id, title);
    }
    if (listTitle && title && listTitle !== title) {
      await log('info', `[detail] 标题同步主页: page="${title.slice(0, 40)}" -> list="${listTitle.slice(0, 40)}"`);
    }
    if (listTitle) title = listTitle;
    title = title || `91Pinse ${id}`;
    let pic = absUrl(metaContent(html, 'og:image'), HOST);
    let picFrom = pic ? 'og' : '';
    if (!pic) {
      // 详情页 og:image 缺失（站点部分页面没有）→ 用列表（主页/分类/搜索）卡片封面兜底
      try { pic = await getListPic(id); } catch (_) {}
      if (pic) picFrom = 'list';
    }
    if (pic) { try { await setListPic(id, pic); } catch (_) {} }
    const desc = cleanText(metaContent(html, 'og:description') || metaContent(html, 'description'));

    // 详情页只返回 playId=id（播放时再 POST playback），避免把有时效的 m3u8 缓存住
    const playId = id;
    const sources = [{ name: '91Pinse', episodes: [{ name: '正片', playId }] }];
    const legacy = buildLegacyPlayFields(sources);

    const item = Object.assign({
      vod_id: id,
      vod_name: title,
      vod_pic: pic,
      vod_content: desc,
      vod_remarks: '高清正片',
      vod_tag: 'video',
      vod_play_sources: sources,
    }, legacy);

    await log('info', `[detail] 返回 id=${id} title=${title.slice(0, 40)} sources=${sources.length} status=${status} pic=${picFrom || 'n'}`);
    return { list: [item] };
  } catch (e) {
    await log('error', `[detail] 失败: ${(e && e.message) || e}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const flag = String((params && params.flag) || '91Pinse');
  const header = { 'User-Agent': UA, 'Referer': `${HOST}/`, 'Origin': HOST };
  if (COOKIE) header['Cookie'] = COOKIE;
  try {
    const raw = String(
      (params && (params.playId || params.play_id || params.ids || params.id || params.url)) || ''
    ).trim();
    await log('info', `[play] 入口 flag=${flag} playId=${raw.slice(0, 120)}`);
    if (!raw) return { urls: [], flag, header, parse: 0 };

    // 1) 直接是媒体直链
    if (/^https?:\/\//i.test(raw) && isMediaUrl(raw)) {
      return { url: raw, urls: [{ name: '正片', url: raw }], flag, header, parse: 0 };
    }

    // 2) 兼容旧编码 playId
    let id = '';
    const dec = decodePlayId(raw);
    if (dec) {
      if (dec.u && isMediaUrl(dec.u)) {
        return { url: dec.u, urls: [{ name: '正片', url: dec.u }], flag, header, parse: 0 };
      }
      id = String(dec.v || '');
    }
    if (!id) id = extractId(raw);
    if (!id) {
      await log('warn', `[play] 无法从 playId 解析视频 id: ${raw.slice(0, 80)}`);
      return { urls: [], flag, header, parse: 0 };
    }

    let url = '';

    // 3) 标准 playback 接口
    try {
      url = await postPlayback(`${HOST}/api/videos/${id}/playback`, `/v/${id}`);
      await log('info', `[play] 标准 playback 命中 id=${id} url=${url.slice(0, 120)}`);
    } catch (e) {
      await log('info', `[play] 标准 playback 失败 id=${id}: ${(e && e.message) || e}`);
    }

    // 4) 用详情页的 playbackApiUrl 再试
    if (!url) {
      try {
        const res = await fetchPage(`/v/${id}`, DETAIL_TTL);
        const api = extractPlaybackApi(res.body || '');
        if (api) {
          const apiUrl = absUrl(api, HOST);
          url = await postPlayback(apiUrl, `/v/${id}`);
          await log('info', `[play] 页面 playbackApiUrl 命中 id=${id} api=${apiUrl} url=${url.slice(0, 120)}`);
        } else {
          await log('info', `[play] 详情页未找到 playbackApiUrl id=${id} status=${res.statusCode}`);
        }
      } catch (e) {
        await log('warn', `[play] 详情页兜底失败 id=${id}: ${(e && e.message) || e}`);
      }
    }

    if (url && isMediaUrl(url)) {
      return { url, urls: [{ name: '正片', url }], flag, header, parse: 0 };
    }
    if (url) {
      // 非典型播放地址（如需要解析的播放页），交给宿主嗅探
      return { url, urls: [{ name: '正片', url }], flag, header, parse: 1 };
    }

    // 5) SDK 嗅探兜底
    if (OmniBox && typeof OmniBox.sniffVideo === 'function') {
      try {
        const sniffed = await OmniBox.sniffVideo(`${HOST}/v/${id}`, header);
        const su = typeof sniffed === 'string' ? sniffed.trim() : String((sniffed && sniffed.url) || '');
        if (su && isMediaUrl(su)) {
          await log('info', `[play] SDK 嗅探命中 id=${id} url=${su.slice(0, 120)}`);
          return { url: su, urls: [{ name: '正片', url: su }], flag, header, parse: 0 };
        }
      } catch (e) {
        await log('info', `[play] SDK 嗅探失败: ${(e && e.message) || e}`);
      }
    }

    await log('warn', `[play] 未取到播放直链 id=${id}，回退详情页 parse=1`);
    return { urls: [{ name: '播放页', url: `${HOST}/v/${id}` }], flag, header, parse: 1 };
  } catch (e) {
    await log('error', `[play] 失败: ${(e && e.message) || e}`);
    return { urls: [], flag, header, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
