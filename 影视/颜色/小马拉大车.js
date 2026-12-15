// @name 小马拉大车
// @author 宝宝巴士
// @description 小马拉大车(hd.xiaomaladach.wiki) 采集源：BST 主题 SSR；分类/详情/搜索；__ARCHIVE_PLAYER__ 直取 m3u8（cdnLine+rawPath，AES-128）；封面走真实 CDN posterImg；Cloudflare+地区限制，建议配 HD_PROXY_URL
// @version 1.0.1
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/小马拉大车.js
// @dependencies axios,cheerio
/**
 * ============ 小马拉大车（hd.xiaomaladach.wiki）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   BST 主题 SSR，有 Cloudflare + 地区限制（本机直连不通，需代理）。
 *   - 首页 /，分类 /category/cate{N}/（100+ 个），详情 /video/{id}/
 *   - 列表卡片 div.bst-card > a[href="/video/{id}/"] > img[data-src=封面]
 *     ★ data-cover 是 loading.jpg 占位图，必须取 data-src
 *   - 封面真实 CDN：53terg.oshaeo.com/image/...（实测 200/97KB/JPEG）
 *   - 详情内嵌 window.__ARCHIVE_PLAYER__ = {
 *       rawPath: "/video/.../xxx_preview.m3u8?t=&us=&sign=",
 *       cdnLine: "https://53terg.oshaeo.com",
 *       posterImg: "https://53terg.oshaeo.com/image/..."
 *     }
 *     播放地址 = cdnLine + rawPath（实测 200 / AES-128 加密，key 与分片均可取）
 *   - 标题是 HTML 实体编码，脚本统一解码
 */
const axios = require('axios');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[xmdc]';
const UA = String(process.env.HD_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const SITE = String(process.env.HD_SITE || 'https://hd.xiaomaladach.wiki').replace(/\/+$/, '');
const TIMEOUT = Math.max(5000, Number(process.env.HD_TIMEOUT || 20000) || 20000);
const PROXY_URL = String(process.env.HD_PROXY_URL || '').trim();

// 首页精选 9 分类（slug + 标题）
const FEATURED_CLASSES = [
  ['cate4', '反差女神'], ['cate5', '网黄福利姬'], ['cate6', '热门FC2'],
  ['cate7', '制服诱惑'], ['cate8', '绿帽淫妻'], ['cate9', '网红明星'],
  ['cate10', '国产微短剧'], ['cate11', '媚黑'], ['cate12', '情侣自拍'],
];
const TOP_CLASSES = [
  { type_id: 'all', type_name: '全部' },
  ...FEATURED_CLASSES.map(([slug, name]) => ({ type_id: slug, type_name: name })),
];
const FILTERS = {};
FILTERS['all'] = [];
for (const [slug] of FEATURED_CLASSES) FILTERS[slug] = [];

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function htmlDecode(s) {
  return String(s || '').replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
/**
 * 【2026-12 实测】列表封面里是主站域名 https://hd.xiaomaladach.wiki/image/...，
 * 但主站该路径不可达（code=000）；真实图床是详情 __ARCHIVE_PLAYER__.cdnLine
 * （默认 53terg.oshaeo.com），同路径在它上面 200/97KB/JPEG。
 * 这里把主站 /image/ 封面的域名换成 CDN（可用 HD_IMG_CDN 覆盖）。
 */
const IMG_CDN = String(process.env.HD_IMG_CDN || 'https://53terg.oshaeo.com').replace(/\/+$/, '');
function fixCoverHost(url) {
  const u = String(url || '').trim();
  if (!u) return u;
  try {
    const p = new URL(u);
    // 仅当是主站域名的 /image/ 路径时才换成 CDN
    if (p.hostname === new URL(SITE).hostname && p.pathname.startsWith('/image/')) {
      return IMG_CDN + p.pathname + p.search;
    }
  } catch (_) {}
  return u;
}

function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }
function normalizeJsonEscapes(s) { return String(s || '').replace(/\\\//g, '/').replace(/\\u0026/g, '&'); }

function axiosCfg() {
  const cfg = {
    timeout: TIMEOUT, validateStatus: () => true,
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Referer': `${SITE}/`,
    },
  };
  if (PROXY_URL) {
    try {
      const u = new URL(PROXY_URL);
      cfg.proxy = { host: u.hostname, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) };
    } catch (_) {}
  }
  return cfg;
}

async function fetchHtml(path) {
  const url = /^https?:\/\//i.test(path) ? path : `${SITE}${path.startsWith('/') ? '' : '/'}${path}`;
  const res = await axios.get(url, axiosCfg());
  if (res.status !== 200 || !res.data) throw new Error(`HTTP ${res.status}`);
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

/** 列表卡片 */
function parseList(html) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const out = [];
  const seen = new Set();
  $('.bst-card').each((_, el) => {
    const $el = $(el);
    const a = $el.find('a[href*="/video/"]').first();
    const href = text(a.attr('href'));
    const m = href.match(/\/video\/(\d+)/);
    if (!m || seen.has(m[1])) return;
    const id = m[1];
    const img = $el.find('img').first();
    // ★ data-cover 是 loading.jpg 占位，取 data-src
    const pic = text(img.attr('data-src') || img.attr('src') || img.attr('data-cover'));
    const title = htmlDecode(text(img.attr('alt')) || text(a.attr('aria-label')).replace(/-\d+$/, '') || text($el.find('.bst-card-title').first().text()));
    if (!title || /loading|logo/i.test(pic)) return;
    seen.add(id);
    out.push({ vod_id: id, vod_name: title, vod_pic: pic ? absUrl(pic, SITE) : '', vod_remarks: text($el.find('.bst-duration').first().text()) });
  });
  return out;
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const html = await fetchHtml('/');
    const list = parseList(html).slice(0, 60).map((v) => ({ ...v, vod_pic: fixCoverHost(v.vod_pic) }));
    log('info', `home class=${TOP_CLASSES.length} list=${list.length}`);
    return { class: TOP_CLASSES, filters: FILTERS, list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: FILTERS, list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const cid = String(p.categoryId || p.type_id || p.tid || 'all').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  try {
    let path;
    if (!cid || cid === 'all') path = '/';
    else path = page > 1 ? `/category/${cid}/page/${page}/` : `/category/${cid}/`;
    let html;
    try { html = await fetchHtml(path); }
    catch (_) { if (cid && cid !== 'all') html = await fetchHtml(`/category/${cid}/`); else throw Error('首页请求失败'); }
    const list = parseList(html).map((v) => ({ ...v, vod_pic: fixCoverHost(v.vod_pic) }));
    log('info', `category ${cid} page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: list.length, limit: 20, list };
  } catch (e) {
    log('error', `category ${cid} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 20, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    // 站点搜索路径探测
    let html = '';
    for (const path of [
      `/search?keyword=${encodeURIComponent(kw)}${page > 1 ? `&page=${page}` : ''}`,
      `/search/${encodeURIComponent(kw)}${page > 1 ? `/page/${page}` : ''}/`,
      `/index.php/search/wd/${encodeURIComponent(kw)}`,
    ]) {
      try { html = await fetchHtml(path); if (parseList(html).length) break; } catch (_) {}
    }
    const list = parseList(html).map((v) => ({ ...v, vod_pic: fixCoverHost(v.vod_pic) }));
    log('info', `search "${kw}" page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: list.length, limit: 20, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

/** 解析 window.__ARCHIVE_PLAYER__ */
function parseArchivePlayer(html) {
  const s = String(html || '');
  const i = s.indexOf('__ARCHIVE_PLAYER__');
  if (i < 0) return null;
  const eq = s.indexOf('=', i);
  const start = s.indexOf('{', eq);
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let j = start; j < s.length; j++) {
    const c = s[j];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = j + 1; break; } }
  }
  if (end < 0) return null;
  try {
    const d = JSON.parse(s.slice(start, end));
    return {
      rawPath: normalizeJsonEscapes(text(d.rawPath)),
      cdnLine: normalizeJsonEscapes(text(d.cdnLine)),
      posterImg: normalizeJsonEscapes(text(d.posterImg)),
    };
  } catch (_) { return null; }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const id = (raw.match(/\/video\/(\d+)/) || [])[1] || raw;
    const html = await fetchHtml(`/video/${id}/`);
    const $ = cheerio.load(html, { decodeEntities: false });
    const title = htmlDecode(text($('h1').first().text())) || htmlDecode(text(($('title').first().text() || '').split('-')[0])) || `视频 ${id}`;
    const ap = parseArchivePlayer(html);
    // 播放地址 = cdnLine + rawPath
    let playUrl = '';
    if (ap && ap.rawPath) {
      if (/^https?:\/\//i.test(ap.rawPath)) playUrl = ap.rawPath;
      else if (ap.cdnLine) playUrl = ap.cdnLine.replace(/\/+$/, '') + (ap.rawPath.startsWith('/') ? '' : '/') + ap.rawPath;
    }
    const pic = (ap && ap.posterImg) || text($('.bst-card-cover img').first().attr('data-src'));
    const eps = playUrl ? [{ name: '正片', playId: playUrl }] : [];
    log('info', `detail ${id} title=${title.slice(0, 30)} play=${playUrl ? 'yes' : 'no'}`);
    return {
      list: [{
        vod_id: id, vod_name: title, vod_pic: pic ? absUrl(pic, SITE) : '', vod_remarks: '',
        vod_play_from: eps.length ? '默认线路' : '',
        vod_play_url: eps.length ? `正片$${playUrl}` : '',
        vod_play_sources: eps.length ? [{ name: '默认线路', episodes: eps }] : [],
      }],
    };
  } catch (e) {
    log('error', `detail ${raw} ${e.message}`);
    return { list: [] };
  }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.url || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    let url = '';
    if (/^https?:\/\//i.test(raw) && /\.m3u8/i.test(raw)) {
      url = raw;
    } else {
      const id = (raw.match(/\/video\/(\d+)/) || [])[1] || raw;
      const html = await fetchHtml(`/video/${id}/`);
      const ap = parseArchivePlayer(html);
      if (ap && ap.rawPath) {
        url = /^https?:\/\//i.test(ap.rawPath)
          ? ap.rawPath
          : (ap.cdnLine || SITE).replace(/\/+$/, '') + (ap.rawPath.startsWith('/') ? '' : '/') + ap.rawPath;
      }
    }
    if (!url) throw new Error('未取到 m3u8');
    log('info', `play url=${url.slice(0, 110)}`);
    // 实测裸请求可播（m3u8/key/分片均 200）；空 header 避免网页端 OPTIONS 预检
    return { urls: [{ name: '正片', url }], flag: 'default', header: {}, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
