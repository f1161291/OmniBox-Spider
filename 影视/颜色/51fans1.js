// @name 51fans1
// @author 宝宝巴士
// @description 51fans1.com（原糖心网/51粉丝网）采集源：Typecho 程序 + DPlayer 播放器，首页/分类/搜索/详情/播放全支持；播放地址从详情页 data-config 中解析 m3u8 直链
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/51fans1.js
// @dependencies axios,cheerio

/**
 * ============ 51fans1.com（51粉丝网/原糖心网）OmniBox 采集源 ============
 *
 * 【站点事实】
 *   Typecho 程序，主题 haijiao3，DPlayer 播放器。
 *   路由：
 *     首页          /
 *     分类          /category/{slug}/           分页 /category/{slug}/{page}/
 *     搜索          /search/{keyword}/          分页 /search/{keyword}/{page}/
 *     详情          /archives/{id}/
 *     首页热门      /order/hot/
 *     首页今日更新  /order/today/
 *
 *   详情页包含多个 <div data-config="...">（HTML 转义 JSON），每个 config 包含
 *     { video: { url: "<m3u8>", type: "hls", ... }, video_player_ads: [...] }
 *   m3u8 直链形如 https://hls.wobiuy.cn/videos5/{hash}/{hash}.m3u8?auth_key=...（带签名，有时效）
 *   封面取自 detail 页图片或列表封面（pic.utukdp.cn CDN）。
 *
 * 【环境变量】
 *   FANS1_HOST       站点基址，默认 https://51fans1.com
 *   FANS1_UA         自定义 User-Agent
 *   FANS1_TIMEOUT    请求超时，默认 15000
 *   FANS1_PAGE_SIZE  每页条数，默认 20
 */

const axios = require('axios');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[51fans1]';
const HOST = String(process.env.FANS1_HOST || 'https://51fans1.com').replace(/\/+$/, '');
const UA = String(process.env.FANS1_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.FANS1_TIMEOUT || 15000) || 15000);
const PAGE_SIZE = Math.max(1, Number(process.env.FANS1_PAGE_SIZE || 20) || 20);

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) {
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
}
function text(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'object') return String(v.name || v.title || v.value || '').trim();
  return String(v).trim();
}
function decodeHtml(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
function absUrl(href, base) {
  const s = String(href || '').trim();
  if (!s) return '';
  if (s.startsWith('data:')) return s;
  try { return new URL(s, base || HOST).href; } catch (_) { return ''; }
}

async function requestOnce(url, options = {}) {
  const res = await axios.get(url, {
    timeout: options.timeout || TIMEOUT,
    responseType: 'text',
    transformResponse: [(d) => d],
    validateStatus: () => true,
    maxRedirects: 5,
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': HOST + '/',
      ...options.headers,
    },
  });
  return { code: res.status || 0, body: typeof res.data === 'string' ? res.data : String(res.data || ''), headers: res.headers || {} };
}

/** 从 detail 页 data-config 属性里解析 DPlayer config，提取 m3u8 地址 */
function extractVideoUrlsFromConfigs(html) {
  const results = [];
  const configRe = /data-config\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = configRe.exec(html)) !== null) {
    let raw = m[1];
    try { raw = decodeHtml(raw); } catch (_) {}
    try {
      const cfg = JSON.parse(raw);
      if (cfg && cfg.video && cfg.video.url) {
        results.push({ url: cfg.video.url, type: cfg.video.type || 'hls' });
      }
    } catch (_) {}
  }
  return results;
}

/** 格式化列表条目 */
function formatItem($item, $) {
  const $a = $item.find('a').first();
  const href = $a.attr('href') || '';
  const idMatch = href.match(/\/archives\/(\d+)\/?/);
  const id = idMatch ? idMatch[1] : href.replace(/\D/g, '');
  if (!id) return null;
  const name = decodeHtml($a.attr('title') || $a.text() || '').trim() || `视频 ${id}`;
  const pic = $item.find('img').attr('src') || $item.find('img').attr('data-original') || $item.find('img').attr('data-cover') || '';
  const duration = $item.find('.duration, .video-duration, [class*="duration"]').text().trim() || '';
  return {
    vod_id: id,
    vod_name: name,
    vod_pic: absUrl(pic, HOST),
    vod_remarks: duration,
  };
}

/** 解析列表页 HTML */
function parseList(html, baseUrl) {
  const $ = cheerio.load(html);
  const items = [];
  const selectors = ['article', '.post-card', '.media-card', '.video-card', '.entry-card', '.post-item', '.archive-item', '.item', '.card'];
  let found = false;
  for (const sel of selectors) {
    $(sel).each((i, el) => {
      const it = formatItem($(el), $);
      if (it) { items.push(it); found = true; }
    });
    if (found && items.length) break;
  }
  if (!items.length) {
    $('a[href*="/archives/"]').each((i, el) => {
      const $a = $(el);
      const href = $a.attr('href') || '';
      const idMatch = href.match(/\/archives\/(\d+)\/?/);
      const id = idMatch ? idMatch[1] : '';
      if (!id) return;
      const name = decodeHtml($a.attr('title') || $a.text() || '').trim() || `视频 ${id}`;
      const $parent = $a.closest('article, .post-card, .media-card, .video-card, .entry-card, .post-item, .item, .card, div');
      const pic = $parent.find('img').attr('src') || $parent.find('img').attr('data-original') || $parent.find('img').attr('data-cover') || '';
      items.push({
        vod_id: id,
        vod_name: name,
        vod_pic: absUrl(pic, HOST),
        vod_remarks: '',
      });
    });
  }
  const seen = new Set();
  return items.filter(it => {
    if (seen.has(it.vod_id)) return false;
    seen.add(it.vod_id);
    return true;
  });
}

/** 解析分页信息 */
function parsePagination($, currentPage) {
  let maxPage = currentPage;
  $('.van-pagination__item--page, .pagination a, .page-numbers, .page-number').each((i, el) => {
    const t = $(el).text().trim();
    const n = parseInt(t, 10);
    if (n && n > maxPage) maxPage = n;
  });
  if (maxPage <= currentPage) maxPage = currentPage + 1;
  return maxPage;
}

/* ---------------- 五方法 ---------------- */

async function home(params) {
  const p = params || {};
  const page = Math.max(1, Number(p.page || p.pg || 1));
  try {
    const res = await requestOnce(`${HOST}/`);
    const list = parseList(res.body, HOST);
    log('info', `home page=${page} list=${list.length}`);
    return {
      page,
      pagecount: list.length >= PAGE_SIZE ? page + 1 : page,
      total: page * PAGE_SIZE,
      limit: PAGE_SIZE,
      list,
    };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const tid = String(p.categoryId || p.tid || p.id || '').trim();
  const page = Math.max(1, Number(p.page || p.pg || 1));
  if (!tid) return { page: 1, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  try {
    const url = page > 1 ? `${HOST}/${tid.replace(/\/$/, '')}/${page}/` : `${HOST}/${tid.replace(/\/$/, '')}/`;
    const res = await requestOnce(url);
    const list = parseList(res.body, HOST);
    const $ = cheerio.load(res.body);
    const maxPage = parsePagination($, page);
    log('info', `category ${tid} page=${page} list=${list.length} maxPage=${maxPage}`);
    return {
      page,
      pagecount: maxPage,
      total: maxPage * PAGE_SIZE,
      limit: PAGE_SIZE,
      list,
    };
  } catch (e) {
    log('error', `category ${tid} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  const page = Math.max(1, Number(p.page || p.pg || 1));
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const url = page > 1 ? `${HOST}/search/${encodeURIComponent(kw)}/${page}/` : `${HOST}/search/${encodeURIComponent(kw)}/`;
    const res = await requestOnce(url);
    const list = parseList(res.body, HOST);
    const $ = cheerio.load(res.body);
    const maxPage = parsePagination($, page);
    log('info', `search "${kw}" page=${page} list=${list.length} maxPage=${maxPage}`);
    return {
      page,
      pagecount: maxPage,
      total: maxPage * PAGE_SIZE,
      limit: PAGE_SIZE,
      list,
    };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const id = (raw.match(/\/archives\/(\d+)\/?/) || [])[1] || raw.replace(/\D/g, '');
    const url = `${HOST}/archives/${id}/`;
    const res = await requestOnce(url);
    const $ = cheerio.load(res.body);

    let title = $('h1, h2, .post-title, .entry-title, .article-title').first().text().trim();
    if (!title) title = documentTitle(res.body) || `视频 ${id}`;
    title = decodeHtml(title);

    let pic = $('.post-cover img, .entry-cover img, .article-cover img, .post-thumbnail img, .video-cover img').attr('src')
      || $('.post-cover img, .entry-cover img, .article-cover img, .post-thumbnail img, .video-cover img').attr('data-original')
      || $('meta[property="og:image"]').attr('content') || '';
    pic = absUrl(pic, HOST);

    const content = $('.post-content, .entry-content, .article-content, .post-excerpt, .entry-excerpt').first().text().trim() || '';

    const videoUrls = extractVideoUrlsFromConfigs(res.body);
    const sources = [];
    const episodes = [];
    let epIndex = 0;
    for (const v of videoUrls) {
      epIndex++;
      episodes.push({ name: `第${epIndex}集`, playId: v.url });
    }
    if (episodes.length) {
      sources.push({ name: '默认线路', episodes });
    }

    const vod_remarks = '';
    const vod_actor = '';
    const vod_date = $('time, .post-date, .entry-date, .article-date, .date').first().text().trim() || '';

    log('info', `detail ${id} title="${title.slice(0, 40)}" episodes=${episodes.length}`);
    return {
      list: [{
        vod_id: id,
        vod_name: title,
        vod_pic: pic,
        vod_content: content,
        vod_actor: vod_actor,
        vod_year: vod_date ? vod_date.slice(0, 4) : '',
        vod_remarks,
        vod_play_from: sources.map(s => s.name).join('$$$'),
        vod_play_url: sources.map(s => s.episodes.map(e => `${e.name}$${e.playId}`).join('#')).join('$$$'),
        vod_play_sources: sources,
      }]
    };
  } catch (e) {
    log('error', `detail ${raw} ${e.message}`);
    return { list: [] };
  }
}

function documentTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeHtml(m[1]).replace(/\s*\|\s*51fans\s*$/i, '').trim() : '';
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.url || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    log('info', `play url=${raw.slice(0, 110)}`);
    return {
      urls: [{ name: '正片', url: raw }],
      flag: 'default',
      header: {},
      parse: 0,
      danmaku: '',
    };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
