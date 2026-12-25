// @name 18sht
// @author 宝宝巴士
// @description 18sht.com（色花堂）采集源：Laravel SSR + 详情页 #mse[data-url] 直出 AES-128 HLS；首页/分类(热门/最新/标签/AV专题)/搜索/详情/播放五方法；封面 AES-128-CBC 解密为 data URI。v1.1.0：m3u8/key/ts 全链要求 Referer=https://18sht.com/，OmniBox 网页端无法下发 header 导致 567/403，新增内置本地流代理（Node 带正确 Referer 转发并改写清单）解决播放
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/18sht.js
// @dependencies axios,cheerio

/**
 * ============ 18sht.com（色花堂）OmniBox 采集源 ============
 *
 * 【站点事实（实测）】
 *   Laravel SSR 站，可直连。与 91porn.fun 同源技术栈（同 pic.hfdqcn.cn 封面 CDN）。
 *
 *   路由：
 *     首页        /
 *     热门榜      /video/now-month-hot/     分页 /video/now-month-hot/{n}/
 *     最近更新    /video/new-update/        分页 /video/new-update/{n}/
 *     标签        /tag/{keyword}/           分页 /tag/{keyword}/page/{n}/
 *     AV专题      /av/theme/{id}/           分页 /av/theme/{id}/{n}/
 *     搜索        /video/search/{kw}/  → 301 → /tag/{kw}/
 *     详情        /video/{id}/ 或 /video/av/{id}/
 *
 *   列表卡片：
 *     <div class="video-item">
 *       <a href="/video/179390/">
 *         <img src="poster_loading.png" data-src="https://pic.hfdqcn.cn/...webp?auth_key=...">
 *       </a>
 *       <h3>标题</h3>
 *     </div>
 *   —— 真实封面在 img[data-src]（src 是 loading 占位图）。
 *   封面是 AES-128-CBC 密文（Content-Type binary/octet-stream），前端 lazyload.js
 *   用 key=f5d965df75336270 / iv=97b60394abc2fbe1 解密后渲染，本脚本同款解密为 data URI。
 *
 *   详情页播放器：
 *     <div id="mse" data-video="179390" data-url="<m3u8>" data-url-hevc="<m3u8>" data-poster="...">
 *   m3u8 为 AES-128 HLS（#EXT-X-KEY 给出 key URI），播放器可直接播；cdn-config 显示
 *   video_m3u8_cdn_enabled=0，无需额外鉴权头。
 *
 * 【环境变量】
 *   SHT_HOST / SHT_UA / SHT_TIMEOUT / SHT_PAGE_SIZE
 *   SHT_COVER_DISABLE / SHT_COVER_TIMEOUT / SHT_COVER_CONCURRENCY
 *   SHT_COVER_TOTAL_TIMEOUT / SHT_COVER_MAX（封面解密保护，默认最多前 24 条、总超时 4s）
 *   SHT_PROXY_PORT   本地流代理端口，默认 10018（避开红果.js 的 10008）
 *   SHT_PROXY_HOST   本地流代理监听地址，默认 0.0.0.0
 *   SHT_PROXY_BASE   外部可访问的代理基址（跨机部署时填，如 http://192.168.1.5:10018）
 *   SHT_NO_PROXY     设为 1 关闭本地流代理，直接返回 m3u8 直链
 */

const axios = require('axios');
const { spawn } = require('child_process');
const fs = require('fs');
let cheerio = null;
function getCheerio() { if (!cheerio) cheerio = require('cheerio'); return cheerio; }
let crypto, http, https, zlib;
try {
  crypto = require('crypto');
  http = require('http');
  https = require('https');
  zlib = require('zlib');
} catch (_) {}

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) { OmniBox = { log(l, m) { try { console.error(`[${l}] ${m}`); } catch (_) {} } }; }
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

const PREFIX = '[18sht]';
const HOST = String(process.env.SHT_HOST || 'https://18sht.com').replace(/\/+$/, '');
const UA = String(process.env.SHT_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.SHT_TIMEOUT || 15000) || 15000);
const PAGE_SIZE = Math.max(1, Number(process.env.SHT_PAGE_SIZE || 24) || 24);

// 封面 AES-128-CBC（与站点 lazyload.js 一致）
const COVER_AES_KEY = Buffer.from('f5d965df75336270', 'latin1');
const COVER_AES_IV = Buffer.from('97b60394abc2fbe1', 'latin1');
const COVER_TIMEOUT = Math.max(1500, Number(process.env.SHT_COVER_TIMEOUT || 4000) || 4000);
const COVER_CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.SHT_COVER_CONCURRENCY || 4) || 4));
const COVER_TOTAL_TIMEOUT = Math.max(1000, Number(process.env.SHT_COVER_TOTAL_TIMEOUT || 4000) || 4000);
const COVER_MAX = Math.max(0, Number(process.env.SHT_COVER_MAX || 24) || 0);
const COVER_DISABLE = process.env.SHT_COVER_DISABLE === '1' || !crypto || !http || !https || !zlib;
// 本地流代理配置：m3u8/key/ts 全链要求 Referer=https://18sht.com/
const PROXY_PORT = Number(process.env.SHT_PROXY_PORT || 10018);
const PROXY_HOST = String(process.env.SHT_PROXY_HOST || '0.0.0.0').trim();
const PROXY_BASE = String(process.env.SHT_PROXY_BASE || '').trim().replace(/\/+$/, '');
const NO_PROXY = process.env.SHT_NO_PROXY === '1';
const IS_PROXY_PROCESS = process.argv.includes('--sht-stream');
const UPSTREAM_REFERER = `${HOST}/`;
let _proxySpawn = null;

// 站点导航分类（从首页提取）
const CATEGORIES = [
  { type_id: 'new-update', type_name: '最近更新', path: '/video/new-update/' },
  { type_id: 'now-month-hot', type_name: '热门排行榜', path: '/video/now-month-hot/' },
  { type_id: 'theme_2', type_name: '角色扮演', path: '/av/theme/2/' },
  { type_id: 'theme_5', type_name: '中文字幕', path: '/av/theme/5/' },
  { type_id: 'theme_6', type_name: '制服诱惑', path: '/av/theme/6/' },
  { type_id: 'theme_7', type_name: '主奴调教', path: '/av/theme/7/' },
  { type_id: 'theme_12', type_name: '无码高清', path: '/av/theme/12/' },
  { type_id: 'theme_8', type_name: '凌辱强暴', path: '/av/theme/8/' },
];
const TOP_CLASSES = [{ type_id: 'home', type_name: '首页精选' }, ...CATEGORIES];
function buildFilters() {
  return {
    'new-update': [{ key: 'sort', name: '排序', init: 'new-update',
      value: CATEGORIES.map((c) => ({ name: c.type_name, value: c.type_id })) }],
  };
}
function pickFilter(p, key) {
  const src = (p && (p.filters || p.extend || p.ext || p.filter)) || {};
  if (typeof src !== 'object') return '';
  const v = src[key];
  return String(Array.isArray(v) ? (v[0] || '') : (v || '')).trim();
}


/* ==================== 本地流代理（绕过浏览器 Origin/Referer 限制） ====================
 * 实测：18sht 的 m3u8/key/ts 都要求 Referer=https://18sht.com/；
 * 带 OmniBox 网页端 Origin/Referer 时 m3u8 返回 567、key/ts 返回 403。
 * OmniBox 网页端 play() 的 header 不可靠，且 hls.js 拉 key/ts 不会带 play header，
 * 因此由 Node 进程起本地 HTTP 代理，带正确 Referer 转发并把清单里的 key/ts
 * 改写成代理地址；播放器只访问本地地址，彻底绕开防盗链和 CORS。
 */
function fetchUpstream(urlStr, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const req = client.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search, method: 'GET',
      headers: {
        'User-Agent': UA,
        'Referer': UPSTREAM_REFERER,
        'Accept': '*/*',
        'Accept-Encoding': 'identity',
        ...extraHeaders,
      },
      timeout: 20000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('上游超时')));
    req.end();
  });
}
function proxyUrl(target, base) {
  return `${base}/seg?u=${encodeURIComponent(target)}`;
}
function rewriteManifestSafe(text, origin, base) {
  m_base = origin;
  return String(text)
    .replace(/URI="([^"]+)"/g, (_, u) => {
      try { return `URI="${proxyUrl(new URL(u, origin).href, base)}"`; } catch (_) { return `URI="${u}"`; }
    })
    .split('\n').map((line) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return line;
      try { return proxyUrl(new URL(t, origin).href, base); } catch (_) { return line; }
    }).join('\n');
}
async function serveProxy(req, res) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
    'Access-Control-Allow-Headers': '*',
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let u;
  try { u = new URL(req.url || '/', 'http://localhost'); } catch (_) { res.writeHead(400, cors); return res.end('bad url'); }
  if (u.pathname === '/__health') { res.writeHead(200, cors); return res.end('ok'); }
  const target = u.searchParams.get('u') || '';
  const isManifestRoute = u.pathname === '/m3u8';
  if (!/^https?:\/\//i.test(target) || (!isManifestRoute && !/\.(?:m3u8|ts|key|m4s)(?:[?#]|$)/i.test(target))) {
    res.writeHead(400, cors); return res.end('invalid target');
  }
  const base = `${u.protocol}//${req.headers.host || '127.0.0.1:' + PROXY_PORT}`;
  try {
    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;
    const r = await fetchUpstream(target, headers);
    const ok = r.status >= 200 && r.status < 400;
    if (!ok) { res.writeHead(r.status, cors); return res.end(r.body); }
    const ct = String(r.headers['content-type'] || 'application/octet-stream');
    if (isManifestRoute || /\.m3u8(?:[?#]|$)/i.test(target) || ct.includes('mpegurl') || r.body.subarray(0, 7).toString() === '#EXTM3U') {
      const out = rewriteManifestSafe(r.body.toString('utf8'), target, base);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(out);
    }
    const outHeaders = { ...cors, 'Content-Type': ct, 'Accept-Ranges': 'bytes' };
    if (r.headers['content-range']) outHeaders['Content-Range'] = r.headers['content-range'];
    res.writeHead(r.status, outHeaders);
    return res.end(r.body);
  } catch (e) {
    res.writeHead(502, cors);
    return res.end(`proxy error: ${e.message}`);
  }
}
async function startProxyServer() {
  const httpMod = require('http');
  const server = httpMod.createServer(serveProxy);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PROXY_PORT, PROXY_HOST, resolve);
  });
  console.error(`[18sht-proxy] 监听 ${PROXY_HOST}:${PROXY_PORT}`);
}
async function pingProxy() {
  try {
    const r = await axios.get(`http://127.0.0.1:${PROXY_PORT}/__health`, { timeout: 800, validateStatus: () => true });
    return r.status === 200;
  } catch (_) { return false; }
}
async function ensureProxy() {
  if (await pingProxy()) return true;
  if (_proxySpawn) return _proxySpawn;
  if (!PROXY_BASE && typeof __filename === 'string' && __filename) {
    _proxySpawn = (async () => {
      try {
        const child = spawn(process.execPath, [__filename, '--sht-stream', String(PROXY_PORT)], {
          detached: true, stdio: 'ignore', env: process.env,
        });
        child.unref();
        for (let i = 0; i < 12; i++) {
          await new Promise((r) => setTimeout(r, 200));
          if (await pingProxy()) return true;
        }
      } catch (e) { log('warn', `独立代理进程拉起失败: ${e.message}`); }
      try { await startProxyServer(); return true; } catch (e) { log('warn', `同进程代理监听失败: ${e.message}`); return false; }
    })().finally(() => { _proxySpawn = null; });
    return _proxySpawn;
  }
  try { await startProxyServer(); return true; } catch (e) { log('warn', `代理监听失败: ${e.message}`); return false; }
}
function detectHost() {
  if (PROXY_BASE) return PROXY_BASE;
  const explicit = String(process.env.HOST_IP || '').trim();
  if (explicit) return `http://${explicit}:${PROXY_PORT}`;
  return `http://127.0.0.1:${PROXY_PORT}`;
}

module.exports = { home, category, detail, search, play };
if (IS_PROXY_PROCESS) { startProxyServer().catch((e) => { console.error(e.message); process.exit(1); }); }
else { runner.run(module.exports); }

function log(level, msg) {
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
  try { process.stderr.write(`[${level}] ${PREFIX} ${msg}\n`); } catch (_) {}
}
function decodeHtml(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
function absUrl(href, base) {
  const s = String(href || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  try { return new URL(s, base || HOST).href; } catch (_) { return ''; }
}

async function requestHtml(path, params = {}) {
  const qs = Object.entries(params)
    .filter(([, v]) => v !== '' && v != null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const url = `${HOST}${path}${qs ? (path.includes('?') ? '&' : '?') + qs : ''}`;
  const res = await axios.get(url, {
    timeout: TIMEOUT, validateStatus: () => true,
    responseType: 'text', transformResponse: [(d) => d],
    maxRedirects: 5,
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Referer': `${HOST}/`,
    },
  });
  if (res.status < 200 || res.status >= 400) throw new Error(`HTTP ${res.status}`);
  return { url, body: typeof res.data === 'string' ? res.data : String(res.data || '') };
}

/* ---------------- 封面 AES 解密（与 91porn.fun 同套） ---------------- */
function fetchCoverBinary(urlStr, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 4) return reject(new Error(`封面重定向过多: ${urlStr}`));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const req = client.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search, method: 'GET',
      headers: {
        'User-Agent': UA, Referer: `${u.origin}/`,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9', 'Accept-Encoding': 'gzip, deflate, br',
      },
      timeout: COVER_TIMEOUT,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(fetchCoverBinary(new URL(res.headers.location, u.href).href, redirectCount + 1));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const enc = (res.headers['content-encoding'] || '').toLowerCase();
        const finish = (buf) => resolve({ statusCode: res.statusCode || 200, body: buf });
        if (enc === 'gzip') zlib.gunzip(raw, (e, x) => finish(e ? raw : x));
        else if (enc === 'deflate') zlib.inflate(raw, (e, x) => finish(e ? raw : x));
        else if (enc === 'br') zlib.brotliDecompress(raw, (e, x) => finish(e ? raw : x));
        else finish(raw);
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('封面请求超时')));
    req.end();
  });
}
function isCdnImg(url) {
  if (typeof url !== 'string' || !url) return false;
  return ['/xiao/', '/upload/upload/', '/upload_01/', '/uploads/', '/cloud/', '/new/'].some((s) => url.includes(s));
}
function sniffImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}
function decryptCoverBytes(raw) {
  const plain = sniffImageType(raw);
  if (plain) return { mime: plain, body: raw };
  try {
    const d = crypto.createDecipheriv('aes-128-cbc', COVER_AES_KEY, COVER_AES_IV);
    const out = Buffer.concat([d.update(raw), d.final()]);
    const mime = sniffImageType(out);
    if (mime) return { mime, body: out };
  } catch (_) {}
  return null;
}
const coverCache = new Map();
async function resolveCover(url) {
  if (!url || COVER_DISABLE) return url || '';
  if (coverCache.has(url)) return coverCache.get(url);
  if (!isCdnImg(url)) { coverCache.set(url, url); return url; }
  try {
    const res = await fetchCoverBinary(url);
    if (res.statusCode !== 200 || !res.body || !res.body.length) { coverCache.set(url, url); return url; }
    const decoded = decryptCoverBytes(res.body);
    if (!decoded) { coverCache.set(url, url); return url; }
    const dataUri = `data:${decoded.mime};base64,${decoded.body.toString('base64')}`;
    coverCache.set(url, dataUri);
    return dataUri;
  } catch (e) {
    log('info', `[cover] 抓取/解密失败 ${url}: ${e.message}`);
    coverCache.set(url, url);
    return url;
  }
}
async function resolveCovers(list) {
  if (COVER_DISABLE || !Array.isArray(list) || !list.length) return list;
  const target = COVER_MAX > 0 ? list.slice(0, COVER_MAX) : list;
  let cursor = 0, timedOut = false;
  const worker = async () => {
    while (cursor < target.length && !timedOut) {
      const idx = cursor++;
      const item = target[idx];
      if (item && item.vod_pic) {
        try { item.vod_pic = await resolveCover(item.vod_pic); } catch (_) {}
      }
    }
  };
  const n = Math.min(COVER_CONCURRENCY, target.length);
  const work = Promise.all(Array.from({ length: n }, () => worker()));
  await Promise.race([
    work,
    new Promise((resolve) => setTimeout(() => { timedOut = true; resolve(); }, COVER_TOTAL_TIMEOUT)),
  ]);
  return list;
}

/* ---------------- 解析工具 ---------------- */
function pickImage($card) {
  const $img = $card.find('img').first();
  const cands = [$img.attr('data-src'), $img.attr('data-original'), $img.attr('data-fallback-src'), $img.attr('src')];
  for (const c of cands) {
    if (c && !/poster_loading|loading\.svg|loading\.png|data:/i.test(c)) return absUrl(c, HOST);
  }
  return '';
}
function pickDuration(html) {
  const m = String(html || '').match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
  return m ? m[1] : '';
}
function parseList(html) {
  const $ = getCheerio().load(html);
  const items = [], seen = new Set();
  $('.video-item').each((i, el) => {
    const $card = $(el);
    const $a = $card.find('a[href*="/video/"]').first();
    const href = $a.attr('href') || $card.attr('href') || '';
    const idMatch = href.match(/\/video\/(?:av\/)?(\d+)\/?/);
    const id = idMatch ? idMatch[1] : '';
    if (!id || seen.has(id)) return;
    seen.add(id);
    const title = decodeHtml($card.find('h3, h2').first().text() || $card.find('img').first().attr('alt') || '').trim() || `视频 ${id}`;
    const tags = [];
    $card.find('a[href*="/tag/"], a[href*="/av/tag/"]').each((j, t) => {
      const n = decodeHtml($(t).text()).trim();
      if (n) tags.push(n);
    });
    items.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pickImage($card),
      vod_remarks: pickDuration($card.html()),
      vod_actor: [...new Set(tags)].slice(0, 5).join(','),
    });
  });
  if (!items.length) {
    $('a[href*="/video/"]').each((i, el) => {
      const $a = $(el);
      const id = (($a.attr('href') || '').match(/\/video\/(?:av\/)?(\d+)\/?/) || [])[1] || '';
      if (!id || seen.has(id)) return;
      seen.add(id);
      const title = decodeHtml($a.attr('title') || $a.text() || '').trim() || `视频 ${id}`;
      const $parent = $a.closest('.video-item, li, div');
      items.push({ vod_id: id, vod_name: title, vod_pic: pickImage($parent), vod_remarks: '', vod_actor: '' });
    });
  }
  return items;
}
function parseMaxPage(html, current, mode) {
  let max = Math.max(1, current || 1);
  const cleaned = String(html || '').replace(/&amp;/gi, '&');
  // tag 页用 /tag/{kw}/page/{n}/；video/av 页用 /{n}/
  const re = mode === 'tag' ? /\/page\/(\d+)\//g : /\/(?:new-update|now-month-hot|theme\/\d+)\/(\d+)\//g;
  cleaned.replace(re, (_, d) => {
    const n = parseInt(d, 10);
    if (n > max) max = n;
    return _;
  });
  return max;
}

/* ---------------- 五方法 ---------------- */
async function home(params, context) {
  const p = params || {};
  const page = Math.max(1, Number(p.page || p.pg || 1));
  try {
    const res = await requestHtml('/');
    const list = await resolveCovers(parseList(res.body));
    log('info', `home page=${page} list=${list.length}`);
    return {
      class: TOP_CLASSES, filters: buildFilters(),
      page, pagecount: list.length >= PAGE_SIZE ? page + 1 : page,
      total: page * PAGE_SIZE, limit: PAGE_SIZE, list,
    };
  } catch (e) {
    log('error', `home 失败: ${e.message}`);
    return { class: TOP_CLASSES, filters: buildFilters(), page: 1, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

async function category(params, context) {
  const p = params || {};
  let tid = String(p.categoryId || p.type_id || p.tid || p.id || '').trim();
  const sort = pickFilter(p, 'sort');
  if (sort && CATEGORIES.some((c) => c.type_id === sort)) tid = sort;
  if (!tid || tid === 'home') tid = 'new-update';
  const page = Math.max(1, Number(p.page || p.pg || 1));
  try {
    let path, mode = 'video';
    if (tid.startsWith('tag:')) {
      path = `/tag/${encodeURIComponent(tid.slice(4))}/`;
      mode = 'tag';
    } else if (tid.startsWith('av/')) {
      path = `/av/${tid.replace(/^\/+/, '')}/`;
    } else {
      const cat = CATEGORIES.find((c) => c.type_id === tid);
      path = cat ? cat.path : `/video/${tid}/`;
    }
    const suffix = mode === 'tag' ? (page > 1 ? `page/${page}/` : '') : (page > 1 ? `${page}/` : '');
    const res = await requestHtml(path.replace(/\/$/, '') + '/' + suffix);
    const list = await resolveCovers(parseList(res.body));
    const maxPage = parseMaxPage(res.body, page, mode);
    log('info', `category ${tid} page=${page} list=${list.length} maxPage=${maxPage}`);
    return {
      class: TOP_CLASSES, filters: buildFilters(),
      page, pagecount: maxPage, total: maxPage * PAGE_SIZE, limit: PAGE_SIZE, list,
    };
  } catch (e) {
    log('error', `category ${tid} 失败: ${e.message}`);
    return { class: TOP_CLASSES, filters: buildFilters(), page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

async function search(params, context) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  const page = Math.max(1, Number(p.page || p.pg || 1));
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const path = `/tag/${encodeURIComponent(kw)}/${page > 1 ? `page/${page}/` : ''}`;
    const res = await requestHtml(path);
    const list = await resolveCovers(parseList(res.body));
    const maxPage = parseMaxPage(res.body, page, 'tag');
    log('info', `search "${kw}" page=${page} list=${list.length} maxPage=${maxPage}`);
    return { page, pagecount: maxPage, total: maxPage * PAGE_SIZE, limit: PAGE_SIZE, list };
  } catch (e) {
    log('error', `search "${kw}" 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params, context) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  const id = raw.replace(/\D/g, '');
  if (!id) return { list: [] };
  try {
    // 详情页两种路由：/video/{id}/ 与 /video/av/{id}/，先试常规
    let res = null, detailUrl = '';
    for (const path of [`/video/${id}/`, `/video/av/${id}/`]) {
      try {
        const r = await requestHtml(path);
        const $ = getCheerio().load(r.body);
        if ($('#mse').attr('data-url') || $('meta[property="og:title"]').attr('content')) {
          res = r; detailUrl = `${HOST}${path}`; break;
        }
      } catch (_) {}
    }
    if (!res) throw new Error('详情页不可用');
    const $ = getCheerio().load(res.body);
    const meta = (k) => $(`meta[property="${k}"]`).attr('content') || $(`meta[name="${k}"]`).attr('content') || '';
    let title = decodeHtml(meta('og:title') || $('h1').first().text() || '').trim();
    if (!title) title = decodeHtml((res.body.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s*[-|]\s*色花堂.*$/i, '').trim() || `视频 ${id}`;
    const $mse = $('#mse');
    let pic = absUrl($mse.attr('data-poster') || meta('og:image') || '', detailUrl);
    pic = await resolveCover(pic);
    const content = decodeHtml(meta('og:description') || $('.video-desc').first().text() || '').trim();
    const tags = [];
    $('a[href*="/tag/"], a[href*="/av/tag/"]').each((i, el) => {
      const n = decodeHtml($(el).text()).trim();
      if (n) tags.push(n);
    });

    const sources = [];
    const mainUrl = decodeHtml($mse.attr('data-url') || '');
    const hevcUrl = decodeHtml($mse.attr('data-url-hevc') || '');
    // playId 保留原始 m3u8；play() 里决定返回代理地址还是直链
    if (mainUrl) sources.push({ name: '主线路', episodes: [{ name: '正片', playId: mainUrl }] });
    if (hevcUrl) sources.push({ name: 'HEVC', episodes: [{ name: '正片', playId: hevcUrl }] });
    if (!sources.length) sources.push({ name: '默认线路', episodes: [{ name: '正片', playId: `${id}|main` }] });

    log('info', `detail ${id} title="${title.slice(0, 40)}" sources=${sources.length} hasPic=${!!pic}`);
    return {
      list: [{
        vod_id: id,
        vod_name: title,
        vod_pic: pic,
        vod_content: content,
        vod_actor: [...new Set(tags)].slice(0, 8).join(','),
        vod_remarks: '',
        vod_play_from: sources.map((s) => s.name).join('$$$'),
        vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$'),
        vod_play_sources: sources,
      }],
    };
  } catch (e) {
    log('error', `detail ${id} 失败: ${e.message}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.url || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  // detail 直接透传 m3u8 直链（签名有时效，若过期可回退详情重新取）
  if (/^https?:\/\//i.test(raw) && /\.(?:m3u8|mp4)(?:[?#]|$)/i.test(raw)) {
    let finalUrl = raw;
    if (!NO_PROXY && /\.m3u8(?:[?#]|$)/i.test(raw)) {
      const ok = await ensureProxy();
      if (ok) {
        finalUrl = `${detectHost()}/m3u8?u=${encodeURIComponent(raw)}`;
        log('info', `play 本地代理 ${finalUrl.slice(0, 100)}`);
      } else {
        log('warn', '本地代理未就绪，回退直链');
      }
    }
    return {
      urls: [{ name: '正片', url: finalUrl }],
      url: finalUrl, flag: 'default',
      header: { 'User-Agent': UA, Referer: `${HOST}/` },
      parse: 0, danmaku: '',
    };
  }
  // 兼容 {id}|{line} 形式：重新抓详情
  const id = raw.split('|')[0].replace(/\D/g, '');
  if (id) {
    try {
      const d = await detail({ videoId: id });
      const sources = d.list[0] && d.list[0].vod_play_sources || [];
      const urls = [];
      for (const s of sources) for (const e of s.episodes) if (/^https?:\/\//i.test(e.playId)) urls.push({ name: s.name, url: e.playId });
      if (urls.length) {
        return {
          urls, url: urls[0].url, flag: 'default',
          header: { 'User-Agent': UA, Referer: `${HOST}/` },
          parse: 0, danmaku: '',
        };
      }
    } catch (e) { log('error', `play 重取详情失败: ${e.message}`); }
  }
  log('error', `play 无法解析 ${raw}`);
  return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
}
