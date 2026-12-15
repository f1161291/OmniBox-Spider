// @name 18J视频
// @author 宝宝巴士
// @description 18J.TV(18j.tv) 采集源：分类/热门/搜索/详情；JSON-LD contentUrl 直取 m3u8（media清单）；封面 img.cdn202608.com WEBP 明文；有地区限制(451)，靠域名池+可选 FlareSolverr
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/18J视频.js
// @dependencies axios,cheerio
/**
 * ============ 18J.TV（18j.tv）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   - 首页 /，分类 /t/{id}/，分页 /t/{id}-{page}/（data-total 给总页数）
 *     热门 /label/hot/by/{time|hits_day|hits_week|hits_month}/，最新 /label/new/
 *     搜索 /s/wd/{URL编码关键词}/，短视频 /sv/{id}/
 *   - 卡片 li > .box > a[href="/v/{id}-{sid}-{nid}/"] > .vodlist_img img[src]
 *   - 详情 /v/{id}-{sid}-{nid}/ 的 JSON-LD VideoObject.contentUrl = m3u8
 *     （实测 200 / 直接是 media 清单(873分片) / AES-128 key 相对路径 / 分片绝对URL到另一CDN）
 *   - 封面 img.cdn202608.com/.../poster2.webp（明文 WEBP，实测 200/19KB）
 *   - 站点有地区限制（本机 451 error1026），OmniBox 环境可直连则无需代理；
 *     若被拦可配 18J_FLARESOLVERR_URL 或 18J_HOSTS 换域名
 */
const axios = require('axios');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[18j]';
const UA = String(process.env['18J_UA'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const HOSTS = String(process.env['18J_HOSTS'] || 'https://18j.tv').split(',')
  .map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);
const TIMEOUT = Math.max(5000, Number(process.env['18J_TIMEOUT'] || 15000) || 15000);
const FLARE = String(process.env['18J_FLARESOLVERR_URL'] || '').trim();

// 主分类（官网 t/ 路由）
const CATEGORY_GROUPS = [
  { id: 'group:main', name: '主站分类', subs: [
    ['国产', '1'], ['短剧', '9'], ['日韩', '2'], ['欧美', '3'], ['伦理', '4'], ['另类', '6'],
  ]},
  { id: 'group:more', name: '热门题材', subs: [
    ['国产自拍', '11'], ['探花现场', '13'], ['国产AV', '15'], ['福利姬', '16'],
    ['吃瓜黑料', '12'], ['乱伦系列', '14'], ['成人主播', '18'], ['JAV自拍', '20'],
    ['中文字幕', '21'], ['无码中字', '19'], ['JAV无码', '22'], ['AV解说', '23'],
  ]},
  { id: 'group:west', name: '三级专区', subs: [
    ['欧美大片', '24'], ['黑人专区', '25'], ['留学生', '26'], ['港台三级', '27'],
    ['日韩三级', '28'], ['欧美三级', '29'], ['东南亚三级', '51'], ['伪娘', '34'],
  ]},
];
const TOP_CLASSES = [
  ...CATEGORY_GROUPS.map((g) => ({ type_id: g.id, type_name: g.name })),
  { type_id: '@new', type_name: '最新' },
  { type_id: '@hot', type_name: '热门' },
];
function buildClassFilters() {
  const filters = {};
  for (const g of CATEGORY_GROUPS) {
    filters[g.id] = [{
      key: 'sub', name: '子分类', init: '',
      value: g.subs.map(([name, id]) => ({ name, value: id })),
    }];
  }
  filters['@new'] = []; filters['@hot'] = [];
  return filters;
}
function pickSub(p) {
  p = p || {};
  const src = p.filters || p.extend || p.ext || p.filter || {};
  if (typeof src !== 'object') return '';
  const sub = src.sub ?? src['子分类'];
  return String(Array.isArray(sub) ? (sub[0] || '') : (sub || '')).trim();
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function htmlDecode(s) {
  return String(s || '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }

/** FlareSolverr 取页面（可选） */
async function flareGet(url) {
  const res = await axios.post(FLARE.replace(/\/+$/, ''), {
    cmd: 'request.get', url, maxTimeout: 60000,
  }, { timeout: 70000, validateStatus: () => true });
  if (res.data && res.data.status === 'ok' && res.data.solution && res.data.solution.response) {
    return res.data.solution.response;
  }
  throw new Error('FlareSolverr 失败');
}

async function fetchHtml(path) {
  const rel = path.startsWith('/') ? path : `/${path}`;
  let lastErr = null;
  for (const host of HOSTS) {
    const url = `${host}${rel}`;
    try {
      if (FLARE) {
        const body = await flareGet(url);
        if (body && !/Just a moment|error code: 1026/i.test(body.slice(0, 500))) return body;
        throw new Error('FlareSolverr 返回挑战页');
      }
      const res = await axios.get(url, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: `${host}/` },
      });
      if (res.status === 200 && res.data) {
        const body = typeof res.data === 'string' ? res.data : String(res.data);
        if (/Just a moment|error code: 1026|function a2i|cf-challenge/i.test(body.slice(0, 2000))) {
          throw new Error('触发 CF 挑战，可配 18J_FLARESOLVERR_URL');
        }
        return body;
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('请求失败');
}

/** 列表卡片（过滤广告 li） */
function parseList(html) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const out = [];
  const seen = new Set();
  $('li').each((_, li) => {
    const $li = $(li);
    const a = $li.find('a[href*="/v/"]').first();
    const href = text(a.attr('href'));
    const m = href.match(/\/v\/(\d+)-(\d+)-(\d+)/);
    if (!m || seen.has(m[1])) return;
    const img = $li.find('img').first();
    const pic = text(img.attr('src') || img.attr('data-src'));
    const title = htmlDecode(text(img.attr('alt')) || text(a.attr('title')) || text($li.find('.info .title').first().text()) || text($li.find('h3.title').first().text()));
    if (!title || !pic || /logo|loading|icon/i.test(pic)) return;
    seen.add(m[1]);
    out.push({
      vod_id: `${m[1]}-${m[2]}-${m[3]}`,
      vod_name: title,
      vod_pic: absUrl(pic, HOSTS[0]),
      vod_remarks: text($li.find('.vodlist_img span').first().text()) || '',
    });
  });
  return out;
}
function parsePageCount(html, page) {
  const m = String(html || '').match(/data-total="(\d+)"/);
  return m ? Math.max(1, Number(m[1])) : page;
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const html = await fetchHtml('/');
    const list = parseList(html).slice(0, 60);
    log('info', `home class=${TOP_CLASSES.length} list=${list.length}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  let cid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  let sub = pickSub(p);
  if (sub) cid = sub;
  else if (/^group:/i.test(cid)) {
    const g = CATEGORY_GROUPS.find((x) => x.id === cid);
    cid = (g && g.subs[0]) ? g.subs[0][1] : '1';
  }
  try {
    let path;
    if (cid === '@new') path = page > 1 ? `/label/new/${page}/` : '/label/new/';
    else if (cid === '@hot') path = page > 1 ? `/label/hot/by/time/${page}/` : '/label/hot/by/time/';
    else if (!cid || cid === 'all') path = '/';
    else path = page > 1 ? `/t/${cid}-${page}/` : `/t/${cid}/`;
    let html;
    try { html = await fetchHtml(path); }
    catch (_) { if (/^\d+$/.test(cid)) html = await fetchHtml(`/t/${cid}/`); else throw Error('请求失败'); }
    const list = parseList(html);
    const pagecount = parsePageCount(html, page);
    log('info', `category ${cid} page=${page} list=${list.length} pages=${pagecount}`);
    return { page, pagecount, total: pagecount * list.length, limit: list.length, list };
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
    const path = `/s/wd/${encodeURIComponent(kw)}${page > 1 ? `/${page}` : ''}/`;
    const html = await fetchHtml(path);
    const list = parseList(html);
    log('info', `search "${kw}" page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: list.length, limit: 20, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

/** 从 JSON-LD VideoObject.contentUrl 取 m3u8 */
function parsePlayUrl(html) {
  const s = String(html || '');
  // JSON-LD 里的 contentUrl
  const m = s.match(/"contentUrl"\s*:\s*"(https?:\/\/[^"]+\.m3u8[^"]*)"/i);
  if (m) return m[1].replace(/\\\//g, '/');
  // 兜底：任意 m3u8 URL
  const m2 = s.match(/(https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)/i);
  return m2 ? m2[1].replace(/\\\//g, '/') : '';
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const path = /^\/v\//.test(raw) ? raw : `/v/${raw}/`;
    const html = await fetchHtml(path);
    const $ = cheerio.load(html, { decodeEntities: false });
    const ld = html.match(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i);
    let title = '', pic = '';
    if (ld) {
      try {
        const j = JSON.parse(ld[1]);
        const vo = Array.isArray(j) ? j.find((x) => x && x['@type'] === 'VideoObject') : (j && j['@type'] === 'VideoObject' ? j : null);
        if (vo) { title = text(vo.name); if (vo.thumbnailUrl) pic = text(Array.isArray(vo.thumbnailUrl) ? vo.thumbnailUrl[0] : vo.thumbnailUrl); }
      } catch (_) {}
    }
    if (!title) title = htmlDecode(text($('h1').first().text())) || htmlDecode(text(($('title').first().text() || '').split(' - ')[0])) || `视频 ${raw}`;
    if (!pic) pic = text($('video').first().attr('data-poster') || $('.plyr__poster').first().css('background-image')) || '';
    if (pic && /url\(/i.test(pic)) pic = (pic.match(/url\(["']?([^"')]+)/i) || [])[1] || '';
    const playUrl = parsePlayUrl(html);
    const eps = playUrl ? [{ name: '正片', playId: playUrl }] : [];
    log('info', `detail ${raw} title=${title.slice(0, 30)} play=${playUrl ? 'yes' : 'no'}`);
    return {
      list: [{
        vod_id: raw, vod_name: title, vod_pic: pic ? absUrl(pic, HOSTS[0]) : '', vod_remarks: '',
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
      const path = /^\/v\//.test(raw) ? raw : `/v/${raw}/`;
      const html = await fetchHtml(path);
      url = parsePlayUrl(html);
    }
    if (!url) throw new Error('未取到 m3u8');
    log('info', `play url=${url.slice(0, 110)}`);
    // m3u8 本身裸请求即 200；空 header 避免网页端 OPTIONS 预检
    return { urls: [{ name: '正片', url }], flag: 'default', header: {}, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
