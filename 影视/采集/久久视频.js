// @name 久久视频
// @author 宝宝巴士
// @description 久久情色网(jiujiu.live) 采集源：列表浏览（首页/分类/搜索），封面+标题+详情；站点有 CF 盾，脚本内置多手段抓取（直连/常见绕过）；播放走详情/外链
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/久久视频.js
// @dependencies axios,cheerio
/**
 * ============ 久久情色网（jiujiu.live）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   Yii2 + Vue SSR，Cloudflare 盾（部分地区直连返回 CF challenge）。
 *   - 首页 /、分页 /?page={n}
 *   - 分类 /c/{id}（日本無碼=23 / 中文字幕=9 / 日韓無碼=82 / AV明星=78 …）
 *   - 视频链接 /{数字ID}；搜索 /node/search（需 POST/参数）
 *   - 卡片 .card > .card-media > a[href^="/数字"] img.card-img-top（src=poster2.jpg）
 *   - 封面域名 imgdanaizi*-sss.com:非标准端口，明文 jpg
 *
 * 【定位】列表浏览源：home/category/search/detail 可用。
 *   该站/数字ID 页面实测与首页同构（列表模板），未提供明确 m3u8；
 *   play() 返回详情 URL 交宿主嗅探（parse=1），或外部播放链接（若有）。
 *
 * 【CF 盾】
 *   直连若返回 CF challenge，可配置 JJ_CF_COOKIE（浏览器复制的 cf_clearance + cookie），
 *   或 JJ_PROXY_URL（HTTP 代理）。无 CF 盾时零成本直连。
 */
const axios = require('axios');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[jj]';
const UA = String(process.env.JJ_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const SITE = String(process.env.JJ_SITE || 'https://www.jiujiu.live').replace(/\/+$/, '');
const TIMEOUT = Math.max(5000, Number(process.env.JJ_TIMEOUT || 15000) || 15000);
const CF_COOKIE = String(process.env.JJ_CF_COOKIE || '').trim();
const PROXY_URL = String(process.env.JJ_PROXY_URL || '').trim();

// 分类（官网实测）
const CLASSES = [
  { type_id: '9', type_name: '中文字幕' },
  { type_id: '23', type_name: '日本無碼' },
  { type_id: '82', type_name: '日韓無碼' },
  { type_id: '78', type_name: 'AV明星' },
  { type_id: '31', type_name: '制服誘惑' },
  { type_id: '25', type_name: '歐美精品' },
  { type_id: '24', type_name: '日本有碼' },
  { type_id: '113', type_name: '無碼專區' },
  { type_id: '87', type_name: '動漫精品' },
  { type_id: '55', type_name: '成人動漫' },
  { type_id: '64', type_name: '巨乳美乳' },
  { type_id: '81', type_name: '童顏巨乳' },
];

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function decodeHtml(s) {
  return String(s || '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }

function axiosCfg(extra) {
  const cfg = {
    timeout: TIMEOUT, validateStatus: () => true,
    headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9', ...(extra && extra.headers || {}) },
  };
  if (CF_COOKIE) cfg.headers.Cookie = CF_COOKIE;
  if (PROXY_URL) {
    cfg.proxy = { host: new URL(PROXY_URL).hostname, port: Number(new URL(PROXY_URL).port) || 80 };
  }
  return cfg;
}

/** 抓页面：直连 + CF challenge 检测 */
async function fetchHtml(path) {
  const url = /^https?:\/\//i.test(path) ? path : `${SITE}${path.startsWith('/') ? '' : '/'}${path}`;
  const res = await axios.get(url, axiosCfg());
  if (res.status === 200 && res.data) {
    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
    if (/Just a moment|cf-challenge|Attention Required/i.test(body.slice(0, 3000))) {
      throw new Error('Cloudflare 挑战：请设置 JJ_CF_COOKIE 或 JJ_PROXY_URL');
    }
    return body;
  }
  throw new Error(`HTTP ${res.status}`);
}

/** 列表卡片：.card 结构 */
function parseList(html, base) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const out = [];
  const seen = new Set();
  $('.card').each((_, el) => {
    const $el = $(el);
    const a = $el.find('.card-media a[href], a.visited[href]').first();
    const href = text(a.attr('href'));
    const m = href.match(/\/(\d+)\/?(?:\?|$)/);
    if (!m || seen.has(m[1])) return;
    const id = m[1];
    const img = $el.find('img').first();
    const pic = text(img.attr('data-src') || img.attr('src'));
    const title = text(img.attr('alt')) || text($el.find('.lines a, .card-title').first().text()) || text(a.text());
    if (!title || /^首頁|分類|我的收藏|觀看歷史/.test(title)) return;
    seen.add(id);
    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic ? absUrl(pic, base) : '',
      vod_remarks: text($el.find('.imagelabel .badge').first().text()) || '',
    });
  });
  return out;
}
function parsePageCount(html, page) {
  let max = page;
  const re = /[?&]page=(\d+)/gi;
  let m;
  while ((m = re.exec(String(html || '')))) max = Math.max(max, Number(m[1]) || page);
  return Math.max(1, max);
}

/* ---------------- 五方法 ---------------- */
async function home(params) {
  const page = Math.max(1, Number((params || {}).page || 1) || 1);
  try {
    const html = await fetchHtml(page > 1 ? `/?page=${page}` : '/');
    const list = parseList(html, SITE);
    log('info', `home page=${page} list=${list.length}`);
    return { class: CLASSES, filters: {}, list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: CLASSES, filters: {}, list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const cid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  try {
    if (!cid) return home(p);
    const path = `/c/${cid}${page > 1 ? `?page=${page}` : ''}`;
    const html = await fetchHtml(path);
    const list = parseList(html, SITE);
    const pagecount = parsePageCount(html, page);
    log('info', `category ${cid} page=${page} list=${list.length}`);
    return { page, pagecount, total: pagecount * 24, limit: 24, list };
  } catch (e) {
    log('error', `category ${cid} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 24, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    // 站点搜索：/node/search?q=xxx（实测 GET 有效）
    const html = await fetchHtml(`/node/search?q=${encodeURIComponent(kw)}${page > 1 ? `&page=${page}` : ''}`);
    const list = parseList(html, SITE);
    log('info', `search "${kw}" page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 24 ? page + 1 : page, total: list.length, limit: 24, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw || !/^\d+$/.test(raw)) return { list: [] };
  try {
    const html = await fetchHtml(`/${raw}`);
    const $ = cheerio.load(html, { decodeEntities: false });
    // 标题：从卡片里找当前 id 对应项；否则取 title
    let title = '';
    $(`.card a[href="/${raw}"]`).each((_, a) => {
      const $a = $(a);
      title = text($a.find('img').attr('alt')) || text($a.text());
      if (title) return false;
    });
    if (!title) title = text($('title').first().text()) || '视频';
    const pic = text($(`a[href="/${raw}"] img`).first().attr('src'));
    const playId = `${SITE}/${raw}`;
    log('info', `detail ${raw} title=${title.slice(0, 40)}`);
    return {
      list: [{
        vod_id: raw, vod_name: title, vod_pic: pic ? absUrl(pic, SITE) : '',
        vod_remarks: '',
        vod_play_from: '页面',
        vod_play_url: `正片$${playId}`,
        vod_play_sources: [{ name: '页面', episodes: [{ name: '正片', playId }] }],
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
  // 详情 URL：交宿主嗅探（该站播放由 JS 动态注入，脚本未发现静态 m3u8）
  const url = /^https?:\/\//i.test(raw) ? raw : absUrl(raw, SITE);
  log('info', `play 交宿主嗅探 ${url.slice(0, 100)}`);
  return {
    urls: [{ name: '页面嗅探', url }], flag: 'default',
    header: { 'User-Agent': UA, Referer: `${SITE}/` }, parse: 1, danmaku: '',
  };
}
