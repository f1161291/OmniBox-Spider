// @name thebjav
// @version 1.0.4
// @author omnibox-spider
// @description thebjav.com（韩国 BJ 录播）采集源：WordPress REST 直读（posts/_embed 取标题封面分类演员 + X-WP-TotalPages 拿总页数），分类来自 /wp-json/wp/v2/categories，详情回源文章页取 iframe 播放码（embedorigin.cc/e/{code}），播放走「embed 页取一次性 ad token → ?ad= 换出真实 m3u8」两段式，parse=0 直出
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/国外/thebjav.js
// @dependencies -
//
// 环境变量（全部可选）：
//   THEBJAV_HOST         站点根，默认 https://thebjav.com
//   THEBJAV_EMBED_HOST   播放器站，默认 https://embedorigin.cc
//   THEBJAV_UA           自定义 UA
//   THEBJAV_TIMEOUT      单请求超时毫秒，默认 25000
//   THEBJAV_PER_PAGE     每页条数，默认 20（WP 上限 100）
//   THEBJAV_HOME_PAGES   首页聚合页数，默认 2（=40 条）
//   THEBJAV_HD_COVER     1/0，详情封面是否用原图，默认 1
//   THEBJAV_DEBUG        1 打印详细日志

/**
 * ============ thebjav（韩国 BJ）OmniBox 采集源 ============
 *
 * 【站点事实（2026-12-15 实测）】
 *  1) thebjav.com 是标准 WordPress + WPST 视频主题，<html lang="ko-KR">，内容为韩国 BJ 录屏。
 *     所有图文流量都由 Cloudflare 前置缓存，直连即可，无登录。
 *  2) 【关键】WordPress REST API 完全开放，比抓 HTML 稳定得多：
 *       /wp-json/wp/v2/posts?per_page=20&page=1&_embed=1
 *         → 200，响应头带 x-wp-total / x-wp-totalpages（分类 1 共 65512 条 / 3276 页）
 *       /wp-json/wp/v2/categories?per_page=100
 *         → 全部分类 id/slug/name/parent/count
 *       /wp-json/wp/v2/posts?search=kw&page=N&_embed=1   → 搜索（pandaclass 共 846 条 / 43 页）
 *       /wp-json/wp/v2/posts?categories=<id>&page=N      → 分类
 *     单条 post 里 content.rendered 是空字符串，iframe 不在 REST 里，需要回源文章页。
 *  3) 分类树（count>0 的 7 个）：Korean BJ(1,65512)、Pandatv(3446,20421)、
 *     Afreecatv(3449,2047)、Korean Amateur(3705,1117)、Flextv(3447,761)、
 *     Popkontv(3448,717)、Mafiatv(3452,115)。fc2ppv/fc2top/高画質動画 均为 0 条。
 *  4) 封面：wp:featuredmedia.media_details.sizes 提供多档，
 *       wpst_thumb_large = -640x360.jpg（注意：实测是 WEBP 内容，content-type image/webp）
 *       medium_large     = -768x432.jpg（真 JPEG，103KB，列表用这档最稳）
 *       full             = thumb_<code>.jpg 原图（1014×570，140~220KB，详情用）
 *     图床同源、无防盗链（不带 Referer 也 200），直接给 URL 即可，无需内联。
 *  5) 【播放·核心】文章页里是 <iframe src="https://embedorigin.cc/e/{code}">。
 *     embed 页是 Next.js，内含
 *       <script id="so-play" type="application/json">{"data":{...,"hls":"","ad":"<base64>",...}}</script>
 *     首次请求 hls/mp4 恒为空字符串，data.ad 才是钥匙（base64 解码为
 *     adgate|{code}|{expiry}|{nonce}）。立即用
 *       GET https://embedorigin.cc/e/{code}?ad=<encodeURIComponent(ad)>
 *     二次请求，同一 so-play 里 data.hls 就变成真实 m3u8。
 *     ⚠ ad token 一次性且短时效：复用即 {"error":"This link has expired, please reload the page"}
 *       （HTTP 仍 200），所以 play 每次都必须"先取新 token 再立刻兑换"，不能缓存。
 *     不需要 Cookie、不需要 Referer（实测均通过），但 header 里还是带上。
 *  6) 落地 m3u8 在 s2/s3/o4.so279tk.cc/file/{exp}/{sig}/{uuid}/master.m3u8
 *     （域名会轮换，路径里带过期时间戳），master 里 #EXT-X-STREAM-INF 指向
 *     video/video.m3u8 + audio/track-1/audio.m3u8（音轨分离）。
 *     媒体播放列表用 #EXT-X-BYTERANGE + 绝对 URI
 *       https://lh3.googleusercontent.com/d/<fileId>=d
 *     做分片（streamorigin 的"无限容量"套路，靠 Google Drive 存片），无 EXT-X-KEY。
 *     ⚠ 分片在 googleusercontent 上，中国大陆直连不通、必须由播放器侧走代理；
 *       脚本侧只能保证把正确的 m3u8 交出去（parse=0）。
 *  7) 排序：WP REST 的 orderby 白名单里没有 rand（传 orderby=rand 直接 400
 *     rest_invalid_param），所以"随机"= 先取总页数再随机跳页（上限 500 页）仍按 date 倒序。
 *  8) 旧的 embedwish.com/e/{code} 域名返回 426B 的
 *     "File is no longer available as it expired or has been deleted."（死链），
 *     更早的文章连 iframe 都没有 → 一律优雅失败，交宿主嗅探兜底。
 *  9) 卡片封面文件名与播放码一一对应：thumb_<code>.jpg ↔ /e/<code>，
 *     所以 REST 拿不到 iframe 时可用封面文件名反推播放码兜底。
 */

'use strict';

let OmniBox;
let HAS_SDK = false;
try {
  OmniBox = require('omnibox_sdk');
  HAS_SDK = !!(OmniBox && typeof OmniBox.log === 'function');
} catch (_) {
  OmniBox = {};
}
let runner;
try { runner = require('spider_runner'); } catch (_) { runner = { run() {} }; }

const http = require('http');
const https = require('https');
const zlib = require('zlib');

const PREFIX = '[thebjav]';
const ENV = 'THEBJAV';
const HOST = String(process.env[`${ENV}_HOST`] || 'https://thebjav.com').replace(/\/+$/, '');
const EMBED_HOST = String(process.env[`${ENV}_EMBED_HOST`] || 'https://embedorigin.cc').replace(/\/+$/, '');
const UA = String(process.env[`${ENV}_UA`] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const TIMEOUT = Math.max(3000, Number(process.env[`${ENV}_TIMEOUT`]) || 25000);
const PER_PAGE = Math.min(100, Math.max(1, Number(process.env[`${ENV}_PER_PAGE`]) || 20));
const HOME_PAGES = Math.min(5, Math.max(1, Number(process.env[`${ENV}_HOME_PAGES`]) || 2));
const HD_COVER = String(process.env[`${ENV}_HD_COVER`] || '1') !== '0';
const DEBUG = String(process.env[`${ENV}_DEBUG`] || '') === '1';
const API = `${HOST}/wp-json/wp/v2`;

function log(level, message) {
  const line = `${PREFIX}[${level}] ${message}`;
  if (level === 'debug' && !DEBUG) return;
  try {
    if (HAS_SDK && typeof OmniBox.log === 'function') {
      const p = OmniBox.log(level === 'debug' ? 'info' : level, line);
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return;
    }
  } catch (_) {}
  try { process.stderr.write(`${line}\n`); } catch (_) {}
}

/* ---------------- HTTP（原生实现，零依赖） ---------------- */
function requestOnce(url, opts, redirectLeft) {
  const o = opts || {};
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error(`bad url ${url}`)); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(url, {
      headers: {
        'User-Agent': UA,
        'Accept': o.accept || 'text/html,application/xhtml+xml,application/json,*/*',
        'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8,zh-CN;q=0.7',
        'Accept-Encoding': 'gzip, deflate, br',
        'Referer': o.referer || `${HOST}/`,
      },
      timeout: TIMEOUT,
    }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location && redirectLeft > 0) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, url).toString(); } catch (_) { return reject(new Error('bad redirect')); }
        return requestOnce(next, opts, redirectLeft - 1).then(resolve, reject);
      }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      let stream = res;
      if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br' && zlib.createBrotliDecompress) stream = res.pipe(zlib.createBrotliDecompress());
      else if (enc === 'br') { res.destroy(); return reject(new Error('brotli unsupported')); }
      const chunks = [];
      let size = 0;
      stream.on('data', (c) => { chunks.push(c); size += c.length; if (size > 12 * 1024 * 1024) { res.destroy(); } });
      stream.on('end', () => resolve({ status: code, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      stream.on('error', reject);
    });
    req.on('timeout', () => { req.destroy(new Error(`timeout ${TIMEOUT}ms`)); });
    req.on('error', reject);
  });
}

async function request(url, opts, retries) {
  const left = retries === undefined ? 1 : retries;
  let lastErr;
  for (let i = 0; i <= left; i += 1) {
    try {
      const res = await requestOnce(url, opts, 3);
      if (res.status >= 500 && i < left) { lastErr = new Error(`HTTP ${res.status}`); continue; }
      return res;
    } catch (e) {
      lastErr = e;
      if (i >= left) break;
    }
  }
  throw lastErr || new Error('request failed');
}

async function getText(url, opts) {
  const res = await request(url, opts);
  return res;
}

async function getJson(url, opts) {
  const res = await request(url, opts ? { ...opts, accept: 'application/json' } : { accept: 'application/json' });
  let data;
  try {
    data = JSON.parse(res.body);
  } catch (e) {
    throw new Error(`JSON 解析失败 HTTP ${res.status} len=${res.body.length} preview=${bodyPreview(res.body)}`);
  }
  if (res.status >= 400) {
    const msg = (data && data.message) || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return { data, headers: res.headers, status: res.status };
}

function bodyPreview(body, max) {
  const n = max || 140;
  return String(body || '').replace(/\s+/g, ' ').trim().slice(0, n);
}

function qs(params) {
  const parts = [];
  Object.keys(params || {}).forEach((k) => {
    const v = params[k];
    if (v === undefined || v === null || v === '') return;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  });
  return parts.length ? `?${parts.join('&')}` : '';
}

/* ---------------- 文本工具 ---------------- */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#039': "'" };

function decodeEntities(text) {
  if (!text) return '';
  return String(text)
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch (_) { return m; }
    })
    .replace(/&#(\d+);/g, (m, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch (_) { return m; }
    })
    .replace(/&([a-zA-Z]+|#\d+);/g, (m, name) => (ENTITIES[name] !== undefined ? ENTITIES[name] : m));
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function absUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  return `${HOST}/${s.replace(/^\/+/, '')}`;
}

/* ---------------- 分类缓存 ---------------- */
let catCache = null;
let catCacheAt = 0;
const CAT_TTL = 30 * 60 * 1000;

async function loadCategories(force) {
  const now = Date.now();
  if (!force && catCache && now - catCacheAt < CAT_TTL) return catCache;
  try {
    const { data } = await getJson(`${API}/categories?per_page=100&orderby=count&order=desc`);
    if (Array.isArray(data)) {
      catCache = data;
      catCacheAt = now;
      log('debug', `分类 ${data.length} 个`);
      return catCache;
    }
  } catch (e) {
    log('warn', `分类接口失败: ${e.message}（回退内置分类表）`);
  }
  if (!catCache) {
    catCache = [
      { id: 1, name: 'Korean BJ', slug: 'korean-bj', parent: 0, count: 0 },
      { id: 3446, name: 'Pandatv', slug: 'pandatv', parent: 1, count: 0 },
      { id: 3449, name: 'Afreecatv', slug: 'afreecatv', parent: 1, count: 0 },
      { id: 3705, name: 'Korean Amateur', slug: 'korean-amateur', parent: 0, count: 0 },
      { id: 3447, name: 'Flextv', slug: 'flextv', parent: 1, count: 0 },
      { id: 3448, name: 'Popkontv', slug: 'popkontv', parent: 1, count: 0 },
      { id: 3452, name: 'Mafiatv', slug: 'mafiatv', parent: 1, count: 0 },
    ];
    catCacheAt = now;
  }
  return catCache;
}

// 首页筛选器：顶层 key = 分类 ID（type_id），value = 筛选项数组
function buildFilters(classes) {
  const defs = [
    {
      key: 'sort',
      name: '排序',
      init: 'latest',
      value: [
        { name: '最新', value: 'latest' },
        { name: '随机', value: 'random' },
      ],
    },
  ];
  const out = {};
  const targets = (classes || []).filter((c) => c && c.type_id).slice(0, 8);
  targets.forEach((c) => {
    out[String(c.type_id)] = defs.map((d) => ({ ...d, value: d.value.map((v) => ({ ...v })) }));
  });
  // 兜底：一个分类都没取到时，至少给 "1" 一份，保证 map 非空且结构正确
  if (!Object.keys(out).length) out['1'] = defs.map((d) => ({ ...d, value: d.value.map((v) => ({ ...v })) }));
  return out;
}

function buildClasses(cats) {
  // 真实分类接口带 count；内置兜底表没有真实计数（count:0）。若整批都没有正数计数，
  // 就不能按 count>0 过滤，否则断网回退时分类会全被滤掉（首页 class 变空）。
  const hasCount = (cats || []).some((c) => c && Number(c.count) > 0);
  const used = (cats || []).filter((c) => c && (!hasCount || Number(c.count) > 0));
  const tops = used.filter((c) => !c.parent).sort((a, b) => (b.count || 0) - (a.count || 0));
  const kids = used.filter((c) => c.parent).sort((a, b) => (b.count || 0) - (a.count || 0));
  return [...tops, ...kids].map((c) => ({ type_id: String(c.id), type_name: decodeEntities(c.name || c.slug || String(c.id)) }));
}

async function resolveCategoryId(input) {
  const raw = String(input || '').trim();
  if (!raw) return 0;
  const cats = await loadCategories();
  if (/^cat[:_-]?\d+$/i.test(raw)) return Number(raw.replace(/\D+/g, '')) || 0;
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    if (!cats.length || cats.some((c) => Number(c.id) === n)) return n;
    return n;
  }
  const hit = cats.find((c) => String(c.slug || '').toLowerCase() === raw.toLowerCase())
    || cats.find((c) => String(c.name || '').toLowerCase() === raw.toLowerCase());
  return hit ? Number(hit.id) : 0;
}

/* ---------------- post → vod ---------------- */
function embeddedTerms(post) {
  const out = { category: [], post_tag: [], actors: [] };
  const groups = (post && post._embedded && post._embedded['wp:term']) || [];
  groups.forEach((group) => {
    if (!Array.isArray(group)) return;
    group.forEach((t) => {
      if (!t || !t.taxonomy) return;
      if (!out[t.taxonomy]) out[t.taxonomy] = [];
      out[t.taxonomy].push(t);
    });
  });
  return out;
}

function mediaOf(post) {
  const fm = post && post._embedded && post._embedded['wp:featuredmedia'];
  if (Array.isArray(fm) && fm.length) return fm[0] || null;
  return null;
}

// 封面档位：列表用 -768x432.jpg（真 JPEG，103KB）
// 详情用 full 原图（1014×570，140~220KB）；wpst_thumb_large 实为 WEBP 内容，放最后兜底
const COVER_ORDER_LIST = ['medium_large', 'wpst_thumb_large', 'post-thumbnail', 'medium', 'full'];
const COVER_ORDER_DETAIL = ['full', 'medium_large', 'post-thumbnail', 'wpst_thumb_large', 'medium'];

function pickCover(post, opts) {
  const detail = !!(opts && opts.detail) && HD_COVER;
  const order = detail ? COVER_ORDER_DETAIL : COVER_ORDER_LIST;
  const media = mediaOf(post);
  if (!media) return '';
  const sizes = (media.media_details && media.media_details.sizes) || {};
  for (const key of order) {
    const s = sizes[key];
    if (s && s.source_url) return absUrl(s.source_url);
  }
  return absUrl(media.source_url || '');
}

function thumbStem(post) {
  const url = pickCover(post, { detail: true }) || absUrl((mediaOf(post) || {}).source_url || '');
  const m = /thumb_([A-Za-z0-9]{6,24})\.(?:jpe?g|png|webp)/i.exec(url);
  return m ? m[1] : '';
}

function postDate(post) {
  const d = String((post && (post.date || post.date_gmt)) || '');
  return d ? d.slice(0, 10) : '';
}

function formatPost(post, opts) {
  const detail = !!(opts && opts.detail);
  const terms = embeddedTerms(post);
  const actors = (terms.actors || []).map((t) => decodeEntities(t.name)).filter(Boolean);
  const cats = (terms.category || []).map((t) => decodeEntities(t.name)).filter(Boolean);
  const tags = (terms.post_tag || []).map((t) => decodeEntities(t.name)).filter(Boolean);
  const title = stripTags((post.title && post.title.rendered) || '');
  const date = postDate(post);
  const vod = {
    vod_id: String(post.id),
    vod_name: title,
    vod_pic: pickCover(post, { detail }),
    vod_remarks: date || (cats.length ? cats[cats.length - 1] : ''),
    vod_year: date.slice(0, 4),
    vod_area: '韩国',
  };
  if (actors.length) vod.vod_actor = actors.join(',');
  if (tags.length) vod.vod_tag = tags.join(',');
  if (cats.length) vod.vod_class = cats.join(',');
  if (detail) {
    const desc = stripTags((post.excerpt && post.excerpt.rendered) || '');
    const bits = [];
    if (desc) bits.push(desc);
    if (actors.length) bits.push(`演员：${actors.join('、')}`);
    if (cats.length) bits.push(`分类：${cats.join(' / ')}`);
    if (tags.length) bits.push(`标签：${tags.join('、')}`);
    if (date) bits.push(`发布：${date}`);
    vod.vod_content = bits.join('　');
    vod.vod_pubdate = date;
  }
  return vod;
}

function isPageOverflow(e) {
  if (!e) return false;
  const code = e.payload && e.payload.code;
  if (code === 'rest_post_invalid_page_number') return true;
  return /invalid_page_number|頁碼|页码|page number/i.test(String(e.message || ''));
}

function pagingOf(headers, fallbackTotal) {
  const total = Number(headers && headers['x-wp-total']) || fallbackTotal || 0;
  const pages = Number(headers && headers['x-wp-totalpages']) || (total ? Math.ceil(total / PER_PAGE) : 1);
  return { total, pages: Math.max(1, pages) };
}

async function fetchPosts(params) {
  const url = `${API}/posts${qs(params)}`;
  log('debug', `GET ${url}`);
  const { data, headers } = await getJson(url);
  return { posts: Array.isArray(data) ? data : [], headers };
}

/* ---------------- 播放码解析 ---------------- */
function extractCode(html) {
  if (!html) return '';
  const patterns = [
    /(?:embedorigin|embedwish)\.com\/e\/([A-Za-z0-9]{6,24})/i,
    /\/e\/([A-Za-z0-9]{6,24})(?:["'?#]|$)/i,
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m) return m[1];
  }
  const stem = /thumb_([A-Za-z0-9]{6,24})\.(?:jpe?g|png|webp)/i.exec(html);
  return stem ? stem[1] : '';
}

async function codeFromPost(post) {
  const link = absUrl(post && post.link);
  if (link) {
    try {
      const res = await getText(link, { referer: `${HOST}/` });
      if (res.status === 200) {
        const code = extractCode(res.body);
        if (code) {
          log('debug', `文章页取到播放码 ${code} (post ${post.id})`);
          return code;
        }
        if (/expired or has been deleted/i.test(res.body)) {
          log('warn', `post ${post.id} 播放器已下线（embedwish 死链）`);
        } else {
          log('warn', `post ${post.id} 文章页无播放器 iframe（len=${res.body.length}）`);
        }
      } else {
        log('warn', `post ${post.id} 文章页 HTTP ${res.status}`);
      }
    } catch (e) {
      log('warn', `post ${post.id} 文章页抓取失败: ${e.message}`);
    }
  }
  const stem = thumbStem(post);
  if (stem) {
    log('info', `post ${post.id} 播放码回退封面文件名 ${stem}`);
    return stem;
  }
  return '';
}

async function codeFromPlayId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    const e = /\/e\/([A-Za-z0-9]{6,24})/i.exec(s);
    if (e) return e[1];
    const pParam = /[?&]p=(\d+)/.exec(s);
    if (pParam) return codeFromPost(await getJson(`${API}/posts/${pParam[1]}?_embed=1`).then((r) => r.data));
    const tail = /\/posts\/(\d+)/.exec(s);
    if (tail) return codeFromPost(await getJson(`${API}/posts/${tail[1]}?_embed=1`).then((r) => r.data));
    if (/thebjav\.com/i.test(s)) {
      try {
        const res = await getText(s, { referer: `${HOST}/` });
        const code = extractCode(res.body);
        if (code) return code;
      } catch (e) {
        log('warn', `playId 文章页抓取失败: ${e.message}`);
      }
    }
    return '';
  }
  if (/^\d+$/.test(s)) {
    const { data } = await getJson(`${API}/posts/${s}?_embed=1`);
    return codeFromPost(data);
  }
  if (/^[A-Za-z0-9]{6,24}$/.test(s)) return s;
  return '';
}

/* ---------------- so-play 解析 ---------------- */
function parseSoPlay(html) {
  if (!html) return null;
  const m = /<script[^>]*id=["']so-play["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;
  const raw = m[1].trim();
  try {
    const obj = JSON.parse(raw);
    return obj || null;
  } catch (e) {
    log('warn', `so-play JSON 解析失败: ${e.message} preview=${bodyPreview(raw, 80)}`);
    return null;
  }
}

function soData(obj) {
  if (!obj) return {};
  return obj.data || {};
}

function isDeadPlayer(html) {
  return /no longer available as it expired or has been deleted/i.test(String(html || ''));
}

/**
 * embed 页两段式取流：
 *   1) GET /e/{code}            → so-play.data.ad（一次性 token）
 *   2) GET /e/{code}?ad=<token> → so-play.data.hls
 * 任何一步失败都返回 { url:'' , reason }
 */
async function resolveHls(code) {
  const base = `${EMBED_HOST}/e/${encodeURIComponent(code)}`;
  const res1 = await getText(base, { referer: `${HOST}/` });
  if (res1.status !== 200) {
    return { url: '', reason: `embed 页 HTTP ${res1.status}` };
  }
  if (isDeadPlayer(res1.body)) {
    return { url: '', reason: '播放器提示文件已过期/删除' };
  }
  const first = parseSoPlay(res1.body);
  if (!first) return { url: '', reason: 'embed 页无 so-play 数据' };
  const d1 = soData(first);
  if (d1.hls) return { url: String(d1.hls), reason: '' };

  const ad = String(d1.ad || '');
  if (!ad) {
    const err = first.error || first.message || 'so-play 未给出 ad token';
    return { url: '', reason: String(err) };
  }

  const url2 = `${base}?ad=${encodeURIComponent(ad)}`;
  const res2 = await getText(url2, { referer: base });
  if (res2.status !== 200) return { url: '', reason: `ad 兑换 HTTP ${res2.status}` };
  if (isDeadPlayer(res2.body)) return { url: '', reason: '播放器提示文件已过期/删除' };
  const second = parseSoPlay(res2.body);
  if (!second) return { url: '', reason: 'ad 兑换后无 so-play 数据' };
  const d2 = soData(second);
  if (d2.hls) return { url: String(d2.hls), reason: '' };
  const err2 = second.error || second.message || '';
  if (err2) return { url: '', reason: String(err2) };
  if (d2.encoding || d2.status) return { url: '', reason: `视频转码中（${d2.status || d2.encoding}）` };
  return { url: '', reason: 'ad 兑换后 hls 仍为空' };
}

/* ---------------- 五个方法 ---------------- */
async function home(params, context) {
  log('info', `[home] from=${(context && context.from) || 'web'}`);
  const cats = await loadCategories();
  const classes = buildClasses(cats);
  const list = [];
  for (let p = 1; p <= HOME_PAGES; p += 1) {
    try {
      const { posts } = await fetchPosts({ per_page: PER_PAGE, page: p, _embed: 1 });
      posts.forEach((post) => {
        const vod = formatPost(post);
        if (vod.vod_name) list.push(vod);
      });
    } catch (e) {
      log('warn', `[home] 第 ${p} 页失败: ${e.message}`);
      // 不要在 home 里抛异常：宿主会把异常包装成字符串，Go 端就报
      // `cannot unmarshal string into Go value of type models.SpiderHomeResponse`。
      // 这里吞掉并返回结构完整的空首页，让 UI 正常显示分类、只是列表为空。
      if (p === 1) log('error', `[home] 首页抓取失败，按空列表返回：${e.message}`);
      break;
    }
  }
  log('info', `[home] 分类 ${classes.length} 个，列表 ${list.length} 条`);
  return {
    class: classes,
    // ⚠️ 必须是「分类ID -> 筛选项数组」的 map，返回数组会让宿主 Go 端
    // 报 `cannot unmarshal array into Go struct field SpiderHomeResponse.filters of type map[string][]models.SpiderFilter`
    filters: buildFilters(classes),
    list,
  };
}

async function category(params, context) {
  const p = params || {};
  const ext = p.extend || {};
  let typeId = p.type_id || p.typeId || p.id || ext.type_id || '';
  if (typeof typeId === 'string' && typeId.trim().startsWith('{')) {
    try {
      const j = JSON.parse(typeId);
      typeId = j.type_id || j.id || typeId;
    } catch (_) {}
  }
  const page = Math.max(1, Number(p.page || ext.page || 1) || 1);
  const flt = Object.assign({}, (p.filters && typeof p.filters === 'object') ? p.filters : {}, (ext.filters && typeof ext.filters === 'object') ? ext.filters : {});
  const sort = String(p.sort || ext.sort || ext.order || flt.sort || 'latest').toLowerCase();
  const catId = await resolveCategoryId(typeId);
  // WP REST 的 orderby 白名单里没有 rand（传了必 400 rest_invalid_param），
  // 所以"随机"用"先取总页数再随机跳到某一页"实现，仍然走 date 倒序。
  const random = sort === 'random';
  log('info', `[category] type_id=${typeId}→${catId || '(全部)'} page=${page} sort=${sort}`);

  const buildQuery = (n) => {
    const q = { per_page: PER_PAGE, page: n, _embed: 1, orderby: 'date', order: 'desc' };
    if (catId) q.categories = catId;
    return q;
  };

  let posts = [];
  let headers = {};
  let realPage = page;
  try {
    if (random) {
      const first = await fetchPosts(buildQuery(1));
      const pg = pagingOf(first.headers).pages;
      const span = Math.min(pg, 500);
      realPage = 1 + Math.floor(Math.random() * span);
      if (realPage === 1) {
        posts = first.posts;
        headers = first.headers;
      } else {
        const r = await fetchPosts(buildQuery(realPage));
        posts = r.posts;
        headers = r.headers;
      }
    } else {
      const r = await fetchPosts(buildQuery(page));
      posts = r.posts;
      headers = r.headers;
    }
  } catch (e) {
    if (isPageOverflow(e)) {
      log('info', `[category] 页码超界 page=${page}，返回空`);
      let pages = Math.max(1, page - 1);
      try {
        const probe = await fetchPosts(buildQuery(1));
        pages = pagingOf(probe.headers).pages;
      } catch (_) {}
      return { page, pagecount: pages, total: 0, list: [] };
    }
    throw e;
  }
  const paging = pagingOf(headers);
  const list = posts.map((post) => formatPost(post)).filter((v) => v.vod_name);
  log('info', `[category] ${list.length} 条 / 总 ${paging.total} / ${paging.pages} 页${random ? `（随机页 ${realPage}）` : ''}`);
  return { page: realPage, pagecount: paging.pages, total: paging.total, limit: PER_PAGE, list };
}

async function search(params, context) {
  const p = params || {};
  const wd = String(p.wd || p.keyword || p.kw || p.search || p.word || '').trim();
  const page = Math.max(1, Number(p.page || (p.extend && p.extend.page) || 1) || 1);
  if (!wd) {
    log('warn', '[search] 关键词为空');
    return { page: 1, pagecount: 1, total: 0, list: [] };
  }
  log('info', `[search] wd=${wd} page=${page}`);
  let posts = [];
  let headers = {};
  try {
    const r = await fetchPosts({ search: wd, per_page: PER_PAGE, page, _embed: 1 });
    posts = r.posts;
    headers = r.headers;
  } catch (e) {
    if (isPageOverflow(e)) {
      let pages = Math.max(1, page - 1);
      try {
        const probe = await fetchPosts({ search: wd, per_page: PER_PAGE, page: 1, _embed: 0 });
        pages = pagingOf(probe.headers).pages;
      } catch (_) {}
      return { page, pagecount: pages, total: 0, list: [] };
    }
    throw e;
  }
  const paging = pagingOf(headers);
  const list = posts.map((post) => formatPost(post)).filter((v) => v.vod_name);
  log('info', `[search] ${list.length} 条 / 总 ${paging.total} / ${paging.pages} 页`);
  return { page, pagecount: paging.pages, total: paging.total, limit: PER_PAGE, list };
}

async function detail(params, context) {
  const p = params || {};
  let id = String(p.vod_id || p.id || p.videoId || p.video_id || '').trim();
  if (!id && p.url) {
    const m = /(\d{4,})/.exec(String(p.url));
    id = m ? m[1] : '';
  }
  id = (/\d{3,}/.exec(id) || [''])[0];
  if (!id) throw new Error('缺少有效 vod_id');
  log('info', `[detail] id=${id}`);

  const { data: post } = await getJson(`${API}/posts/${id}?_embed=1`);
  const vod = formatPost(post, { detail: true });

  let code = '';
  try {
    code = await codeFromPost(post);
  } catch (e) {
    log('warn', `[detail] 播放码解析失败: ${e.message}`);
  }
  const playId = code || absUrl(post.link);
  if (!playId) throw new Error('未取到播放标识');
  log('info', `[detail] ${vod.vod_name} / 播放码 ${code || '(回退文章页)'}`);

  // 播放线路要给两份：
  //   vod_play_sources —— 结构化，新版前端靠它渲染"集数/播放按钮"
  //   vod_play_from / vod_play_url —— legacy，旧版 UI 仍在读
  // 只给 legacy 时详情页有内容但不出播放按钮（lessons #88 / detail-missing-playlines）。
  const episodes = [{ name: '正片', playId }];
  vod.vod_play_sources = [{ name: 'thebjav', episodes }];
  vod.vod_play_from = 'thebjav';
  vod.vod_play_url = episodes.map((e) => `${e.name}$${e.playId}`).join('#');
  // ⚠️ 宿主约定：detail 必须返回 { list: [vod] }。直接返回 vod 对象前端会当"没有详情页"。
  return { list: [vod] };
}

async function play(params, context) {
  const p = params || {};
  const raw = String(p.playId || p.play_id || p.ids || p.url || p.id || '').trim();
  const flag = String(p.flag || 'thebjav');
  const header = {
    'User-Agent': UA,
    'Referer': `${EMBED_HOST}/`,
    'Origin': EMBED_HOST,
    'Accept': '*/*',
  };
  log('info', `[play] playId=${raw.slice(0, 120)} flag=${flag}`);

  try {
    if (/^https?:\/\/[^\s]+\.(?:m3u8|mp4|flv|mkv|webm)(?:\?|#|$)/i.test(raw)) {
      log('info', '[play] 已是媒体直链，透传');
      return { urls: [{ name: '正片', url: raw }], flag, header, parse: 0, danmaku: '' };
    }
    if (raw.startsWith('{')) {
      try {
        const j = JSON.parse(raw);
        return play(Object.assign({}, p, j), context);
      } catch (_) {}
    }
    const code = await codeFromPlayId(raw);
    if (!code) throw new Error('无法解析播放码');
    log('info', `[play] 播放码 ${code}`);

    let resolved = { url: '', reason: '' };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      resolved = await resolveHls(code);
      if (resolved.url) break;
      log('warn', `[play] 第 ${attempt + 1} 次取流失败: ${resolved.reason}`);
      if (/过期|删除|expired|deleted/i.test(resolved.reason)) break;
    }
    if (!resolved.url) throw new Error(resolved.reason || '未取到播放地址');

    log('info', `[play] 成功 m3u8: ${resolved.url.slice(0, 130)}`);
    return { urls: [{ name: '正片', url: resolved.url }], flag, header, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `[play] 失败: ${e.message}（回退宿主嗅探）`);
    const code = /^[A-Za-z0-9]{6,24}$/.test(raw) ? raw : '';
    let fb;
    if (code) fb = `${EMBED_HOST}/e/${code}`;
    else if (/^\d+$/.test(raw)) fb = `${HOST}/?p=${raw}`;
    else fb = absUrl(raw) || `${HOST}/`;
    return { urls: [{ name: '正片（网页嗅探）', url: fb }], flag, header, parse: 1, danmaku: '' };
  }
}

module.exports = { home, category, detail, search, play };

if (runner && typeof runner.run === 'function') {
  try {
    runner.run(module.exports);
  } catch (_) {}
}
