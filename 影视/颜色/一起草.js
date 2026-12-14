// @name 一起草
// @author omnibox-spider
// @description 一起草（haijiaod.com / 17ca.tv 同站）：MacCMS 风格 SSR 站点，固定主域访问；首页/35 个分类/分页/关键词搜索/详情/选集/多线路；详情页 DPlayer 内联 source 与 JSON-LD contentUrl 直取 m3u8（parse=0），单片与多集短剧均支持
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/一起草.js
// @dependencies -
/**
 * ============ 一起草（haijiaod.com）OmniBox 采集源 ============
 * 【站点事实（2026-12-14 实测）】
 *  - 主站 haijiaod.com 为 Cloudflare 前置的 MacCMS 衍生主题（Tailwind），
 *    服务端渲染，直接 GET 即 200，无 JS 挑战、无登录墙。canonical 指向 17ca.tv，
 *    但页面内详情/封面/播放链接均为相对路径，按请求域名拼接即可。
 *  - 首页 / 与 /vod 相同：约 160 张卡片，20 个栏目；卡片 div.video-item：
 *      <a href="/video/play/{id}-{line}-{ep}.html">...
 *      <img data-src="封面" alt="标题"><div class="...">00:34:45</div>
 *      <a class="line-clamp-2 ...">标题</a>
 *  - 分类 /video/Categories/{tid}.html；分页 /video/Categories/{tid}-{page}.html。
 *    另有筛选页 /video/filtering/{tid}-.html、/video/filtering/{tid}-{page}.html。
 *    分类目录页 /label/sort.html 提供全部 35 个分类（硬编码进脚本）。
 *  - 分页信息在 div.pager-label：第 <strong>1</strong>/<strong>3634</strong> 页
 *    以及 span[data-url] 的 data-total。
 *  - 搜索 /search/keyword/wd/{URL编码关键词}.html；
 *    分页 /search/keyword/page/{page}/wd/{关键词}.html。
 *  - 详情 /video/play/{id}-{line}-{ep}.html：
 *      h1 = 标题（多集为《剧名》第N集）
 *      meta[property=og:image] = 封面；meta[name=description] = 简介
 *      JSON-LD VideoObject.contentUrl = m3u8
 *      内联脚本: const source = "https://.../index.m3u8"; let poster = "...";
 *      选集：section.ep-box > div.ep-line（线路名 .ep-line__title）
 *            > ul.ep-list a.ep-btn[href="/video/play/..."]（每集）
 *    单片没有 ep-box，只有正片。
 *  - 播放：m3u8 实测 HTTP 200（AES-128 HLS，key 与分片均可取）；
 *    返回 parse=0 直出，带 UA 与站点 Referer 即可。
 *
 * 【环境变量】
 *  HJ_HOST        主站地址，默认 https://haijiaod.com
 *  HJ_HOSTS       追加备用域名（逗号分隔，主域置顶）
 *  HJ_UA          自定义 User-Agent
 *  HJ_TIMEOUT     单请求超时毫秒，默认 20000
 *  HJ_CACHE_TTL   页面缓存秒数，默认 180（设 0 关闭）
 * ============================================================================
 */
'use strict';

const http = require('http');
const https = require('https');
const zlib = require('zlib');

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) { OmniBox = { log() {} }; }
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

const PREFIX = '[一起草]';
const UA = String(process.env.HJ_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.HJ_TIMEOUT || 20000) || 20000);
const CACHE_TTL = (() => {
  const raw = String(process.env.HJ_CACHE_TTL == null ? '' : process.env.HJ_CACHE_TTL).trim();
  if (raw === '') return 180;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 180;
})();

function normHost(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try { const o = new URL(s); return `${o.protocol}//${o.host}`; } catch (_) { return ''; }
}
const HOSTS = (() => {
  const env = String(process.env.HJ_HOSTS || '').split(',').map(normHost).filter(Boolean);
  const single = normHost(process.env.HJ_HOST || 'https://haijiaod.com');
  return Array.from(new Set([single, ...env].filter(Boolean)));
})();
let HOST = HOSTS[0];

// 分类表来自 /label/sort.html（2026-12-14）
const CATEGORIES = [
  ['9', '成人AI'], ['1', '国产'], ['2', '日韩'], ['3', '欧美'], ['4', '伦理'],
  ['5', '动漫'], ['6', '同性恋'], ['36', 'AI短剧'], ['37', '明星脸'], ['50', 'AI换脸'],
  ['11', '国产自拍'], ['12', '吃瓜黑料'], ['13', '探花现场'], ['14', '乱伦系列'],
  ['15', '国产av'], ['16', '福利姬'], ['18', '成人主播'], ['19', '无码中字'],
  ['20', 'JAV自拍'], ['21', '中文字幕'], ['22', 'jav无码'], ['23', 'AV解说'],
  ['24', '欧美大片'], ['25', '黑人专区'], ['26', '留学生'], ['27', '港台三级'],
  ['28', '日韩三级'], ['29', '欧美三级'], ['51', '东南亚三级'], ['30', '3D动漫'],
  ['31', '次元动漫'], ['32', '男同GAY'], ['33', '女同百合'], ['34', '伪娘'],
];
// 首页 TOP 导航里另有这几个筛选分类（tid 与 Categories 同号）
const FILTER_CATEGORIES = [
  ['1', '国产'], ['2', '日韩'], ['3', '欧美'], ['4', '伦理'], ['5', '动漫'], ['6', '同性恋'],
];

function log(level, msg) {
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
}
function decodeHtml(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
}
function clean(s) {
  return decodeHtml(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function absUrl(u, base) {
  try { return new URL(String(u || '').trim(), base || `${HOST}/`).href; } catch (_) { return ''; }
}

/* ---------------- HTTP ---------------- */
function decompress(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  try {
    if (enc.includes('br')) return zlib.brotliDecompressSync(buf);
    if (enc.includes('gzip')) return zlib.gunzipSync(buf);
    if (enc.includes('deflate')) return zlib.inflateSync(buf);
  } catch (_) {}
  return buf;
}
function nodeRequest(urlStr, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('重定向过多'));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const client = u.protocol === 'https:' ? https : http;
    const headers = {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': `${HOST}/`,
      'Cache-Control': 'no-cache',
    };
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(nodeRequest(new URL(res.headers.location, u).href, redirects + 1));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        const buf = decompress(Buffer.concat(chunks), res.headers['content-encoding']);
        resolve({ statusCode: res.statusCode, headers: res.headers, body: buf.toString('utf8') });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    if (req.setTimeout) req.setTimeout(TIMEOUT, () => req.destroy(new Error(`请求超时(${TIMEOUT}ms)`)));
    req.end();
  });
}

const memCache = new Map();
function cacheGet(key) {
  if (CACHE_TTL <= 0) return null;
  const v = memCache.get(key);
  if (v && Date.now() - v.t < CACHE_TTL * 1000) return v.d;
  return null;
}
function cacheSet(key, d) {
  if (CACHE_TTL <= 0) return;
  if (memCache.size > 500) memCache.clear();
  memCache.set(key, { t: Date.now(), d });
}

async function requestPath(path) {
  const url = /^https?:\/\//i.test(path) ? path : `${HOST}${path.startsWith('/') ? '' : '/'}${path}`;
  const hit = cacheGet(url);
  if (hit) return hit;
  let lastErr;
  for (const base of HOSTS) {
    const target = /^https?:\/\//i.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`;
    try {
      const res = await nodeRequest(target);
      if (res.statusCode === 200 && res.body) {
        HOST = base;
        cacheSet(url, res.body);
        return res.body;
      }
      throw new Error(`HTTP ${res.statusCode}`);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('请求失败');
}

/* ---------------- 解析 ---------------- */
function parseCards(html) {
  const chunks = String(html || '').split('<div class="video-item">').slice(1);
  const list = [];
  const seen = new Set();
  for (const chunk of chunks) {
    const part = chunk.slice(0, 12000);
    const hm = part.match(/\/video\/play\/(\d+-\d+-\d+)\.html/);
    if (!hm) continue;
    const vid = hm[1];
    if (seen.has(vid)) continue;

    const imgTag = (part.match(/<img\b[^>]*>/i) || [])[0] || '';
    let pic = '';
    const ds = imgTag.match(/data-src="([^"]+)"/i);
    if (ds && !/poster_loading/i.test(ds[1])) pic = ds[1];
    if (!pic) {
      const ss = imgTag.match(/\bsrc="([^"]+)"/i);
      if (ss && !/poster_loading/i.test(ss[1]) && !/^data:/i.test(ss[1])) pic = ss[1];
    }
    pic = pic ? absUrl(decodeHtml(pic)) : '';

    const tm = part.match(/<a[^>]*class="[^"]*line-clamp[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    let title = tm ? clean(tm[1]) : '';
    if (!title) title = clean((imgTag.match(/alt="([^"]*)"/i) || [])[1] || '');
    if (!title) continue;

    const dm = part.match(/\b(\d{1,2}:\d{2}:\d{2})\b/);
    const duration = dm ? dm[1] : '';

    seen.add(vid);
    list.push({
      vod_id: vid,
      vod_name: title,
      vod_pic: pic,
      vod_remarks: duration,
    });
  }
  return list;
}

function parsePageCount(html, current) {
  const s = String(html || '');
  let max = Number(current) || 1;
  let m = s.match(/class="pager-label"[^>]*>[\s\S]*?<\/strong>\s*\/\s*<strong>\s*(\d+)\s*<\/strong>/);
  if (m) max = Math.max(max, parseInt(m[1], 10) || 1);
  if (max <= 1) {
    const m2 = s.match(/data-total="(\d+)"[^>]*data-url="[^"]*PAGELINK/i)
      || s.match(/data-url="[^"]*PAGELINK[^"]*"[^>]*data-total="(\d+)"/i);
    if (m2) max = Math.max(max, parseInt(m2[1], 10) || 1);
  }
  const next = s.match(/rel="next"\s+href="[^"]*?(-|\/)(\d+)(?:\.html)?\//);
  if (next) max = Math.max(max, parseInt(next[2], 10) || 1);
  return max;
}

function toPage(raw) {
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function playIdToPath(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/\/video\/play\/(\d+-\d+-\d+)\.html/);
  if (m) return `/video/play/${m[1]}.html`;
  const m2 = s.match(/^(\d+-\d+-\d+)$/);
  if (m2) return `/video/play/${m2[1]}.html`;
  const m3 = s.match(/^(\d+)$/);
  if (m3) return `/video/play/${m3[1]}-1-1.html`;
  return '';
}

function parseDetail(html, rawPath) {
  const s = String(html || '');
  const h1 = s.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const ogTitle = s.match(/<meta\s+property="og:title"\s+content="([^"]*)"/i);
  let title = h1 ? clean(h1[1]) : '';
  if (!title && ogTitle) title = clean(ogTitle[1]).replace(/\s*-\s*一起草\s*$/, '');
  if (!title) {
    const t = s.match(/<title>([\s\S]*?)<\/title>/i);
    title = t ? clean(t[1]).split('_')[0] : '';
  }

  const picM = s.match(/<meta\s+property="og:image"\s+content="([^"]*)"/i)
    || s.match(/let\s+poster\s*=\s*"([^"]+)"/i);
  const pic = picM ? absUrl(decodeHtml(picM[1])) : '';

  const descM = s.match(/<meta\s+property="og:description"\s+content="([^"]*)"/i)
    || s.match(/<meta\s+name="description"\s+content="([^"]*)"/i);
  const desc = descM ? clean(descM[1]) : '';

  const dateM = s.match(/<meta\s+property="video:release_date"\s+content="([^"]*)"/i);
  const year = dateM ? (dateM[1].match(/\b(\d{4})\b/) || [])[1] || '' : '';

  // 简介分类：面包屑里的第一个分类链接
  let typeName = '';
  const bc = s.indexOf('dx-breadcrumbs');
  if (bc >= 0) {
    const seg = s.slice(bc, bc + 2000);
    const cm = seg.match(/href="\/video\/Categories\/\d+\.html"[^>]*>([^<]+)<\/a>/i);
    if (cm) typeName = clean(cm[1]);
  }

  // 线路与选集
  const sources = [];
  const lineRe = /<div class="ep-line">([\s\S]*?)<ul class="ep-list">([\s\S]*?)<\/ul>/g;
  let lm;
  while ((lm = lineRe.exec(s))) {
    const head = lm[1];
    const ul = lm[2];
    const nameM = head.match(/class="ep-line__title"[^>]*>([\s\S]*?)<\/h2>/i);
    const lineName = nameM ? clean(nameM[1]) : `线路${sources.length + 1}`;
    const episodes = [];
    const epRe = /<a\b[^>]*href="([^"]*\/video\/play\/[^"]+\.html)"[^>]*>([\s\S]*?)<\/a>/gi;
    let em;
    while ((em = epRe.exec(ul))) {
      let epName = clean(em[2]);
      if (!epName) {
        const tm = em[0].match(/title="([^"]*)"/i);
        epName = tm ? clean(tm[1]) : `第${episodes.length + 1}集`;
      }
      const p = playIdToPath(em[1]);
      if (p) episodes.push({ name: epName, playId: p });
    }
    if (episodes.length) sources.push({ name: lineName, episodes });
  }
  if (!sources.length) {
    const p = playIdToPath(rawPath);
    if (p) sources.push({ name: '正片', episodes: [{ name: '正片', playId: p }] });
  } else if (rawPath) {
    // 当前播放的那一集排在对应线路末尾即可；顺序保持站点顺序
  }
  return { title, pic, desc, year, typeName, sources };
}

function extractM3u8(html) {
  const s = String(html || '');
  let m = s.match(/const\s+source\s*=\s*"([^"]+)"/i)
    || s.match(/const\s+source\s*=\s*'([^']+)'/i);
  if (m && /\.m3u8/i.test(m[1])) return decodeHtml(m[1]).replace(/\\\//g, '/');
  m = s.match(/"contentUrl"\s*:\s*"([^"]+)"/i);
  if (m && /\.m3u8/i.test(m[1])) return decodeHtml(m[1]).replace(/\\\//g, '/').replace(/\\u0026/gi, '&');
  m = s.match(/["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i);
  if (m) return m[1].replace(/\\\//g, '/').replace(/\\u0026/gi, '&');
  return '';
}

/* ---------------- 五方法 ---------------- */
async function home() {
  const cls = CATEGORIES.map(([id, name]) => ({ type_id: id, type_name: name }));
  try {
    const html = await requestPath('/vod');
    const list = parseCards(html).slice(0, 80);
    log('info', `home class=${cls.length} list=${list.length}`);
    return { class: cls, list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: cls, list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const tid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const page = toPage(p.page);
  if (!tid) return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    // 支持 filter: 前缀走筛选路由：/video/filtering/{tid}-{page}.html
    const isFilter = /^filter:/i.test(tid);
    const id = tid.replace(/^filter:/i, '');
    const path = isFilter
      ? (page > 1 ? `/video/filtering/${id}-${page}.html` : `/video/filtering/${id}-.html`)
      : (page > 1 ? `/video/Categories/${id}-${page}.html` : `/video/Categories/${id}.html`);
    const html = await requestPath(path);
    const list = parseCards(html);
    const pagecount = parsePageCount(html, page);
    log('info', `category ${tid} page=${page} list=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * list.length, limit: list.length, list };
  } catch (e) {
    log('error', `category ${tid} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  const page = toPage(p.page);
  if (!kw) return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const enc = encodeURIComponent(kw);
    const path = page > 1
      ? `/search/keyword/page/${page}/wd/${enc}.html`
      : `/search/keyword/wd/${enc}.html`;
    const html = await requestPath(path);
    const list = parseCards(html);
    const pagecount = parsePageCount(html, page);
    log('info', `search ${kw} page=${page} list=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * list.length, limit: list.length, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  const path = playIdToPath(raw);
  if (!path) { log('error', `detail 无法解析 videoId=${raw}`); return { list: [] }; }
  try {
    const html = await requestPath(path);
    const d = parseDetail(html, path);
    const playFrom = d.sources.map((x) => x.name).join('$$$');
    const playUrl = d.sources
      .map((x) => x.episodes.map((e) => `${e.name}$${e.playId}`).join('#'))
      .join('$$$');
    log('info', `detail ${path} title=${d.title.slice(0, 40)} sources=${d.sources.length}`);
    return {
      list: [{
        vod_id: path,
        vod_name: d.title,
        vod_pic: d.pic,
        vod_content: d.desc,
        vod_year: d.year,
        type_name: d.typeName,
        vod_remarks: d.sources.length > 1 || (d.sources[0] && d.sources[0].episodes.length > 1)
          ? `共${d.sources.reduce((n, x) => n + x.episodes.length, 0)}集` : '',
        vod_play_from: playFrom,
        vod_play_url: playUrl,
        vod_play_sources: d.sources,
      }],
    };
  } catch (e) {
    log('error', `detail ${raw} ${e.message}`);
    return { list: [] };
  }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.url || p.ids || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    // 已是直链
    if (/^https?:\/\//i.test(raw) && /\.m3u8(\?|$)/i.test(raw)) {
      return { urls: [{ name: '默认线路', url: raw }], flag: 'default', header: { 'User-Agent': UA, Referer: `${HOST}/` }, parse: 0, danmaku: '' };
    }
    const path = playIdToPath(raw);
    if (!path) throw new Error('未解析出播放路径');
    const html = await requestPath(path);
    const url = extractM3u8(html);
    if (!url) throw new Error('详情页未找到 m3u8（可能为图文帖或需付费解锁）');
    log('info', `play ${path} m3u8=${url.slice(0, 140)}`);
    return {
      urls: [{ name: '默认线路', url }],
      flag: 'default',
      header: { 'User-Agent': UA, 'Referer': `${HOST}/` },
      parse: 0,
      danmaku: '',
    };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
