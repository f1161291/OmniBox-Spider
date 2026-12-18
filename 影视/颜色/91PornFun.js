// @name 91PornFun
// @author 宝宝巴士
// @description 91porn.fun 站群（主域 + 5 个备用域名自动容灾）采集源：Laravel SSR + POST /api/videos/{id}/playback 返回 AES-128 HLS 直链；封面 AES-128-CBC 解密为 data URI；五方法
// @version 1.2.1
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/91PornFun.js
// @dependencies axios,cheerio

/**
 * ============ 91porn.fun（91porna）OmniBox 采集源 ============
 *
 * 【站点事实（实测）】
 *   Laravel SSR 站，Cloudflare 前置，可直连（无需 CF 盾绕过）。
 *   多域名容灾：主域名 91porn.fun，备用 91porna.com / 91pornvideo.com /
 *   91pornforum.com / dnjtwtgi48217.cloudfront.net / d3ekwyly6r9iur.cloudfront.net，
 *   实测 6 个域名同源（页面结构 + playback 接口一致），任一失败自动切下一个。
 *
 *   路由：
 *     首页    /
 *     分类    /comic/index/video?category={slug}&page={n}
 *     搜索    /comic/index/search?keyword={kw}&page={n}
 *     详情    /comic/index/detail?video_key={id}
 *     内嵌页  /comic/index/embed?id={id}
 *
 *   列表卡片：
 *     <div class="video-item">
 *       <a href="/comic/index/detail?video_key=464062">
 *         <div class="poster"><img src="loading.svg" data-src="https://pic.hfdqcn.cn/...jpeg?auth_key=..."></div>
 *       </a>
 *       <h3>标题</h3>
 *     </div>
 *   —— 真实封面在 img[data-src]，src 是 poster_loading.svg，必须优先取 data-src。
 *
 *   详情页播放器初始化（inline eval 混淆，已解包）真实调用：
 *     POST {HOST}/api/videos/{video_key}/playback   body: {}
 *     返回：
 *       { status:1, data:{
 *           manifest_method:'GET',
 *           streams:{ main:'https://...m3u8?auth_key=...', hevc:'', preview:'...' },
 *           cdn:{ app:'065', authKey:'x-cdn-auth', authValue:'...', m3u8Enabled:true, otherEnabled:false }
 *       }}
 *     m3u8 为 AES-128 HLS，实测不带鉴权头也 200；但浏览器端仍会带
 *     x-cdn-auth / x-cdn-app，本脚本 play() 一并返回，稳妥兼容。
 *
 *   封面坑：详情 og:image 走 expose.eisees.com，实测 HTTP 200 但 0 字节（空响应，前端显示不出）；
 *   封面全部是 AES-128-CBC 密文（Content-Type binary/octet-stream，magic 非标准图片头），
 *   前端 lazyload.js 用 key=f5d965df75336270 / iv=97b60394abc2fbe1 解密后才渲染。
 *   本脚本统一转成 new2.hfdqcn.cn 的 .webp 地址，抓取密文后脚本内解密为 data URI 返回，
 *   彻底绕开空响应域名、签名过期与前端 JS 依赖。
 *
 *   播放签名有时效，detail() 只把 {id}|{line} 作为 playId，
 *   play() 每次实时调 playback 接口取最新 m3u8，避免签名过期。
 *
 * 【环境变量】
 *   PORNFUN_HOSTS     域名列表（逗号分隔，按优先级），默认主域 + 5 个备用域
 *   PORNFUN_HOST      兼容旧单域名变量：设置后置于域名列表首位
 *   PORNFUN_UA / PORNFUN_TIMEOUT / PORNFUN_PAGE_SIZE
 *   PORNFUN_COVER_DISABLE / PORNFUN_COVER_TIMEOUT / PORNFUN_COVER_CONCURRENCY（封面解密）
 *   PORNFUN_COVER_TOTAL_TIMEOUT / PORNFUN_COVER_MAX（主页保护：整体超时 + 解密条数上限）
 */

const axios = require('axios');
let crypto, http, https, zlib;
try {
  crypto = require('crypto');
  http = require('http');
  https = require('https');
  zlib = require('zlib');
} catch (_) {
  // 宿主沙箱若禁用核心模块，自动关闭封面解密，绝不影响主页
}
const cheerio = require('cheerio');
let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) { OmniBox = { log(l, m) { console.log(`[${l}] ${m}`); } }; }
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

const PREFIX = '[91pf]';
// 多域名容灾：主域名在前，备用依次接管
const DEFAULT_HOSTS = [
  'https://91porn.fun',
  'https://91porna.com',
  'https://91pornvideo.com',
  'https://91pornforum.com',
  'https://dnjtwtgi48217.cloudfront.net',
  'https://d3ekwyly6r9iur.cloudfront.net',
];
function normalizeHosts(raw) {
  return String(raw || '').split(',')
    .map((x) => x.trim().replace(/\/+$/, ''))
    .filter((x) => /^https?:\/\//i.test(x));
}
const HOSTS = (() => {
  const custom = normalizeHosts(process.env.PORNFUN_HOSTS);
  if (custom.length) return custom;
  const legacy = normalizeHosts(process.env.PORNFUN_HOST);
  if (legacy.length) return [...legacy, ...DEFAULT_HOSTS.filter((h) => !legacy.includes(h))];
  return DEFAULT_HOSTS.slice();
})();
let preferredHost = HOSTS[0];

/** 依次尝试各域名；成功即记住该域名，后续请求直接从它开始 */
async function tryHosts(worker, label) {
  const order = [preferredHost, ...HOSTS.filter((h) => h !== preferredHost)];
  let lastErr = null;
  for (const host of order) {
    try {
      const result = await worker(host);
      if (host !== preferredHost) log('info', `${label} 切换域名 -> ${host}`);
      preferredHost = host;
      return { ...result, host };
    } catch (e) {
      lastErr = e;
      log('error', `${label} ${host} 失败: ${e.message}`);
    }
  }
  throw lastErr || new Error(`${label} 所有域名均不可用`);
}
const UA = String(process.env.PORNFUN_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.PORNFUN_TIMEOUT || 15000) || 15000);
const PAGE_SIZE = Math.max(1, Number(process.env.PORNFUN_PAGE_SIZE || 24) || 24);
// 封面 AES-128-CBC（与站点 lazyload.js 一致）
const COVER_AES_KEY = Buffer.from('f5d965df75336270', 'latin1');
const COVER_AES_IV = Buffer.from('97b60394abc2fbe1', 'latin1');
const COVER_TIMEOUT = Math.max(1500, Number(process.env.PORNFUN_COVER_TIMEOUT || 4000) || 4000);
const COVER_CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.PORNFUN_COVER_CONCURRENCY || 4) || 4));
const COVER_TOTAL_TIMEOUT = Math.max(1000, Number(process.env.PORNFUN_COVER_TOTAL_TIMEOUT || 4000) || 4000);
const COVER_MAX = Math.max(0, Number(process.env.PORNFUN_COVER_MAX || 24) || 0);
const COVER_DISABLE = process.env.PORNFUN_COVER_DISABLE === '1' || !crypto || !http || !https || !zlib;

// 站点真实分类 slug（从首页 /comic/index/video?category= 提取）
const CATEGORIES = [
  { type_id: 'new_update', type_name: '最新更新' },
  { type_id: 'now_month_hot', type_name: '本月热播' },
  { type_id: 'original', type_name: '原创投稿' },
  { type_id: 'play', type_name: '可播放' },
];
const TOP_CLASSES = [{ type_id: 'home', type_name: '首页精选' }, ...CATEGORIES];
function buildFilters() {
  const filters = {};
  for (const c of CATEGORIES) {
    filters[c.type_id] = [{
      key: 'sort', name: '排序', init: c.type_id,
      value: CATEGORIES.map((x) => ({ name: x.type_name, value: x.type_id })),
    }];
  }
  return filters;
}
function pickFilter(p, key) {
  const src = (p && (p.filters || p.extend || p.ext || p.filter)) || {};
  if (typeof src !== 'object') return '';
  const v = src[key];
  return String(Array.isArray(v) ? (v[0] || '') : (v || '')).trim();
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) {
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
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
  try { return new URL(s, base || HOSTS[0]).href; } catch (_) { return ''; }
}

/** 封面统一走站点前端同款 webp 转换：new2.hfdqcn.cn + pathname + .webp（去签名） */
const COVER_HOST_RE = /^(?:expose\.eisees\.com|pic\.hfdqcn\.cn|new\.hfdqcn\.cn|image\.hfdqcn\.cn|new2\.hfdqcn\.cn)$/i;
function normalizeCover(url, base) {
  const u = absUrl(url, base);
  if (!u) return '';
  try {
    const parsed = new URL(u);
    if (COVER_HOST_RE.test(parsed.hostname)) {
      if (/\.(?:jpe?g|png|bmp)$/i.test(parsed.pathname) && !parsed.pathname.toLowerCase().includes('/static/')) {
        return `https://new2.hfdqcn.cn${parsed.pathname}.webp`;
      }
      parsed.protocol = 'https:';
      parsed.hostname = 'pic.hfdqcn.cn';
      parsed.search = '';
      parsed.hash = '';
      return parsed.href;
    }
  } catch (_) {}
  return u;
}


/** 二进制抓取：保留原始 Buffer（AES 密文不能 toString('utf-8')） */
function fetchCoverBinary(urlStr, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 4) return reject(new Error(`封面重定向过多: ${urlStr}`));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': UA,
        Referer: `${u.origin}/`,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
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
  return ['/xiao/', '/upload/upload/', '/upload_01/', '/uploads/', '/new/'].some((seg) => url.includes(seg));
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
  const plainType = sniffImageType(raw);
  if (plainType) return { mime: plainType, body: raw };
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', COVER_AES_KEY, COVER_AES_IV);
    const out = Buffer.concat([decipher.update(raw), decipher.final()]);
    const mime = sniffImageType(out);
    if (mime) return { mime, body: out };
  } catch (_) {}
  return null;
}

const coverCache = new Map();

/** 加密封面 -> 解密 -> data URI；非加密/失败回退原 URL */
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

/** 限并发批量解密，失败不阻塞列表主链路 */
async function resolveCovers(list) {
  if (COVER_DISABLE || !Array.isArray(list) || !list.length) return list;
  const target = COVER_MAX > 0 ? list.slice(0, COVER_MAX) : list;
  let cursor = 0;
  let timedOut = false;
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
  // 整体超时：超时后未解密的封面保留原 URL，绝不阻塞主页返回
  await Promise.race([
    work,
    new Promise((resolve) => setTimeout(() => { timedOut = true; resolve(); }, COVER_TOTAL_TIMEOUT)),
  ]);
  return list;
}

async function requestHtml(path, params = {}, extra = {}) {
  const qs = Object.entries(params)
    .filter(([, v]) => v !== '' && v != null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const suffix = qs ? (path.includes('?') ? '&' : '?') + qs : '';
  return tryHosts(async (host) => {
    const url = `${host}${path}${suffix}`;
    const res = await axios.get(url, {
      timeout: TIMEOUT, validateStatus: () => true,
      responseType: 'text', transformResponse: [(d) => d],
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Referer': `${host}/`,
        ...extra,
      },
    });
    if (res.status < 200 || res.status >= 400) throw new Error(`HTTP ${res.status}`);
    return { url, body: typeof res.data === 'string' ? res.data : String(res.data || '') };
  }, `GET ${path}`);
}

/** POST 播放接口，返回 {streams, cdn, _host, ...}；全部域名失败返回 null */
async function requestPlayback(id, referer) {
  try {
    return await tryHosts(async (host) => {
      const url = `${host}/api/videos/${encodeURIComponent(id)}/playback`;
      const res = await axios.post(url, {}, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/json',
          'Accept': 'application/json, text/plain, */*',
          'X-Requested-With': 'XMLHttpRequest',
          'Referer': referer || `${host}/comic/index/detail?video_key=${id}`,
          'Origin': host,
        },
      });
      if (res.status < 200 || res.status >= 400) throw new Error(`HTTP ${res.status}`);
      const json = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      if (!json || json.status !== 1 || !json.data || json.data.manifest_method !== 'GET') {
        throw new Error(`status=${json && json.status}`);
      }
      json.data._host = host; // 供 play() 拼 Referer / Origin
      return json.data;
    }, `POST playback ${id}`);
  } catch (e) {
    return null;
  }
}

function pickImage($card) {
  const $img = $card.find('img').first();
  const cands = [$img.attr('data-src'), $img.attr('data-original'), $img.attr('src')];
  for (const c of cands) {
    if (c && !/poster_loading|loading\.svg|data:/i.test(c)) return normalizeCover(c, HOSTS[0]);
  }
  return '';
}
function pickDuration(html) {
  const m = String(html || '').match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
  return m ? m[1] : '';
}

/** 解析列表页所有 .video-item 卡片 */
function parseList(html) {
  const $ = cheerio.load(html);
  const items = [];
  const seen = new Set();
  $('.video-item').each((i, el) => {
    const $card = $(el);
    const $a = $card.find('a[href*="/comic/index/detail?video_key="]').first();
    const href = $a.attr('href') || '';
    const id = (href.match(/[?&]video_key=(\d+)/) || [])[1] || '';
    if (!id || seen.has(id)) return;
    seen.add(id);
    const title = decodeHtml($card.find('h3, h2').first().text() || $card.find('img').first().attr('alt') || $a.attr('title') || '').trim() || `视频 ${id}`;
    const tags = [];
    $card.find('a[href*="/comic/index/search?keyword="]').each((j, t) => {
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
  // 兜底：无卡片结构时直接扫详情链接
  if (!items.length) {
    $('a[href*="/comic/index/detail?video_key="]').each((i, el) => {
      const $a = $(el);
      const id = (($a.attr('href') || '').match(/[?&]video_key=(\d+)/) || [])[1] || '';
      if (!id || seen.has(id)) return;
      seen.add(id);
      const title = decodeHtml($a.attr('title') || $a.text() || '').trim() || `视频 ${id}`;
      const $parent = $a.closest('.video-item, li, div');
      items.push({ vod_id: id, vod_name: title, vod_pic: pickImage($parent), vod_remarks: '', vod_actor: '' });
    });
  }
  return items;
}

function parseMaxPage(html, current) {
  let max = Math.max(1, current || 1);
  String(html || '').replace(/&amp;/gi, '&').replace(/[?&]page=(\d+)/g, (_, d) => {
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
  if (!tid || tid === 'home') tid = 'new_update';
  const page = Math.max(1, Number(p.page || p.pg || 1));
  try {
    const res = await requestHtml('/comic/index/video', { category: tid, page });
    const list = await resolveCovers(parseList(res.body));
    const maxPage = parseMaxPage(res.body, page);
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
    const res = await requestHtml('/comic/index/search', { keyword: kw, page });
    const list = await resolveCovers(parseList(res.body));
    const maxPage = parseMaxPage(res.body, page);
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
  const id = (raw.match(/video_key=(\d+)/) || raw.match(/(\d{4,})/) || [])[1] || raw.replace(/\D/g, '');
  if (!id) return { list: [] };
  try {
    const res = await requestHtml('/comic/index/detail', { video_key: id });
    const detailHost = res.host || HOSTS[0];
    const detailUrl = `${detailHost}/comic/index/detail?video_key=${id}`;
    const $ = cheerio.load(res.body);
    const meta = (k) => $(`meta[property="${k}"]`).attr('content') || $(`meta[name="${k}"]`).attr('content') || '';
    let title = decodeHtml(meta('og:title') || $('h1').first().text() || '').trim();
    if (!title) title = decodeHtml((res.body.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s*[-|]\s*91.*$/i, '').trim() || `视频 ${id}`;
    const pic = await resolveCover(normalizeCover(meta('og:image') || $('.video-desc img').attr('src') || '', detailHost));
    const content = decodeHtml(meta('og:description') || $('.video-desc').first().text() || '').trim();
    const tags = [];
    $('a[href*="/comic/index/search?keyword="]').each((i, el) => {
      const n = decodeHtml($(el).text()).trim();
      if (n) tags.push(n);
    });

    // 实时取一次播放线路，只把 {id}|{line} 作为 playId（避免 m3u8 签名过期）
    const sources = [];
    let pb = null;
    try { pb = await requestPlayback(id, detailUrl); } catch (e) { log('error', `detail playback ${id}: ${e.message}`); }
    const streams = (pb && pb.streams) || {};
    if (streams.main) {
      sources.push({ name: '主线路', episodes: [{ name: '正片', playId: `${id}|main` }] });
    }
    if (streams.hevc) {
      sources.push({ name: 'HEVC', episodes: [{ name: '正片', playId: `${id}|hevc` }] });
    }
    if (!sources.length) {
      sources.push({ name: '默认线路', episodes: [{ name: '正片', playId: `${id}|main` }] });
    }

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
  const raw = String(p.playId || p.url || p.id || p.vod_id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  // playId 形如 "464062|main"
  const parts = raw.split('|');
  const id = String(parts[0] || '').replace(/\D/g, '');
  const line = parts[1] || 'main';
  if (!id) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    const pb = await requestPlayback(id);
    const streams = (pb && pb.streams) || {};
    const url = streams[line] || streams.main || streams.hevc || '';
    if (!url) {
      log('error', `play ${id}|${line} 无可用流`);
      return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
    }
    const cdn = (pb && pb.cdn) || {};
    const playHost = (pb && pb._host) || HOSTS[0];
    const header = {
      'Referer': `${playHost}/`,
      'Origin': playHost,
      'User-Agent': UA,
    };
    if (cdn.authKey && cdn.authValue) header[cdn.authKey] = cdn.authValue;
    if (cdn.app) header['x-cdn-app'] = cdn.app;
    log('info', `play ${id}|${line} -> ${url.slice(0, 100)}`);
    return {
      urls: [{ name: line === 'hevc' ? 'HEVC' : '正片', url }],
      flag: 'default', header, parse: 0, danmaku: '',
    };
  } catch (e) {
    log('error', `play ${id}|${line} 失败: ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
