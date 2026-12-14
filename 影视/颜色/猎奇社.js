// @name 猎奇社
// @author 宝宝巴士
// @description 猎奇社(lieqihub.com) 采集源：内置 lqch cookie 通过 JS 校验；13 分类二级菜单；列表/搜索/详情；封面 pic.tukqxb.cn AES-128 解密内联；详情 DPlayer data-config 直取 m3u8 直链 parse=0
// @version 1.0.1
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/猎奇社.js
// @dependencies axios,crypto
/**
 * ============ 猎奇社（lieqihub.com）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   - 首页/详情有 JS cookie 校验：首请求返回 403 + "Loading" 页，脚本设
 *     Cookie: lqch=1e5cdddc27123224c4bd 后重载即 200。
 *   - 分类 /cid/{slug}/：mrlq 每日猎奇 / zkbt 重口变态 / nnsa 男娘四爱 /
 *     qjmj 迷玩淫乱 / jttp 街头偷拍 / tj SM调教 / shqn 社会青年 /
 *     cghl 吃瓜黑料 / nthy 女同欢愉 / lqjc 猎奇剧场 / lyqt 灵异奇谈 等
 *   - 详情 /post/{id}/：DPlayer 的 data-config(HTML实体) 含
 *     {"video":{"url":"https://hlsapp.tukqxb.cn/.../xxx.m3u8?auth_key=...","type":"hls"}}
 *     实测该 m3u8 裸请求 200 / 100 分片 / AES-128，无需登录、无需 Referer。
 *   - 卡片 article.post-card-item[data-post-id] > a[href="/post/{id}/"] img[x-image-loader-url]
 *   - 封面 pic.tukqxb.cn 为 AES-128-CBC 密文（同海角/爱交网 key/iv），脚本解密内联。
 */
const axios = require('axios');
const crypto = require('crypto');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[lq]';
const UA = String(process.env.LQ_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const SITE = String(process.env.LQ_SITE || 'https://lieqihub.com').replace(/\/+$/, '');
const TIMEOUT = Math.max(5000, Number(process.env.LQ_TIMEOUT || 15000) || 15000);
// 站点的 JS cookie 校验值（可由 LQ_COOKIE 覆盖）
const LQ_COOKIE = String(process.env.LQ_COOKIE || 'lqch=1e5cdddc27123224c4bd').trim();
const COVER_INLINE = process.env.LQ_COVER_INLINE !== '0';
// 封面 AES（与海角/爱交网同源程序同套 key/iv）
const COVER_KEY = Buffer.from(String(process.env.LQ_COVER_KEY || 'f5d965df75336270'), 'latin1');
const COVER_IV = Buffer.from(String(process.env.LQ_COVER_IV || '97b60394abc2fbe1'), 'latin1');

// 官网二级菜单（13 分类，slug 实测）
const CATEGORY_GROUPS = [
  { id: 'group:hot', name: '热门推荐', subs: [
    ['每日猎奇', 'mrlq'], ['重口变态', 'zkbt'], ['男娘四爱', 'nnsa'], ['迷玩淫乱', 'qjmj'],
  ]},
  { id: 'group:toupai', name: '偷拍调教', subs: [
    ['街头偷拍', 'jttp'], ['SM调教', 'tj'], ['社会青年', 'shqn'],
  ]},
  { id: 'group:gossip', name: '吃瓜黑料', subs: [
    ['吃瓜黑料', 'cghl'], ['女同欢愉', 'nthy'],
  ]},
  { id: 'group:story', name: '剧情猎奇', subs: [
    ['猎奇剧场', 'lqjc'], ['灵异奇谈', 'lyqt'], ['恐怖动漫', 'kbdm'], ['国风汉服', 'gfhf'],
  ]},
];
const TOP_CLASSES = CATEGORY_GROUPS.map((g) => ({ type_id: g.id, type_name: g.name }));
function buildClassFilters() {
  const filters = {};
  for (const g of CATEGORY_GROUPS) {
    filters[g.id] = [{
      key: 'sub', name: '子分类', init: '',
      value: [{ name: '全部', value: '' }, ...g.subs.map(([name, slug]) => ({ name, value: slug }))],
    }];
  }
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
function text(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  return String(v).trim();
}
function decodeHtml(s) {
  return String(s || '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }

const HTTP_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9',
  'Cookie': LQ_COOKIE,
  'Referer': `${SITE}/`,
};

/** 抓页面（自带 lqch cookie 通过校验） */
async function fetchHtml(path) {
  const url = /^https?:\/\//i.test(path) ? path : `${SITE}${path.startsWith('/') ? '' : '/'}${path}`;
  const res = await axios.get(url, { timeout: TIMEOUT, validateStatus: () => true, headers: HTTP_HEADERS });
  if (res.status === 200 && res.data) return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  throw new Error(`HTTP ${res.status}${res.status === 403 ? '（cookie 校验失败，可设 LQ_COOKIE 覆盖）' : ''}`);
}

/** 封面 AES 解密为 data URI */
async function resolveCover(url) {
  const u = text(url);
  if (!u || !COVER_INLINE || !/^https?:/i.test(u)) return u;
  try {
    const res = await axios.get(u, {
      timeout: 8000, responseType: 'arraybuffer', validateStatus: () => true,
      headers: { 'User-Agent': UA, Referer: `${SITE}/` },
    });
    if (res.status !== 200 || !res.data) return u;
    const buf = Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data);
    if (buf[0] === 0xff && buf[1] === 0xd8) return u; // 已是明文
    try {
      const d = crypto.createDecipheriv('aes-128-cbc', COVER_KEY, COVER_IV);
      const out = Buffer.concat([d.update(buf), d.final()]);
      if (out.length > 100 && out[0] === 0xff && out[1] === 0xd8) return `data:image/jpeg;base64,${out.toString('base64')}`;
      if (out.slice(0, 8).toString('hex') === '89504e470d0a1a0a') return `data:image/png;base64,${out.toString('base64')}`;
      if (out.slice(0, 4).toString() === 'RIFF' && out.slice(8, 12).toString() === 'WEBP') return `data:image/webp;base64,${out.toString('base64')}`;
    } catch (_) {}
  } catch (_) {}
  return u;
}
async function fillCovers(list) {
  if (!COVER_INLINE || !Array.isArray(list)) return list;
  let idx = 0;
  const workers = Array.from({ length: Math.min(4, list.length) }, async () => {
    while (idx < list.length) {
      const i = idx++;
      if (list[i].vod_pic) list[i].vod_pic = await resolveCover(list[i].vod_pic);
    }
  });
  await Promise.all(workers);
  return list;
}

/** 从列表页反查某个 post 的封面（详情页自身 og:image 是站点默认图、x-image-loader 是广告图） */
async function findCoverFromLists(id) {
  const tried = new Set();
  async function scan(path) {
    if (tried.has(path)) return '';
    tried.add(path);
    try {
      const html = await fetchHtml(path);
      // 精确定位该 post 卡片块，再取块内图片
      const i = html.indexOf(`data-post-id="${id}"`);
      const j = i >= 0 ? i : html.indexOf(`/post/${id}/`);
      if (j < 0) return '';
      const seg = html.slice(Math.max(0, j - 300), j + 1200);
      const m = seg.match(/(?:x-image-loader-url|data-src|src)="([^"]+\.(?:jpe?g|png|webp|gif)[^"]*)"/i);
      return m ? m[1] : '';
    } catch (_) { return ''; }
  }
  // 先首页，再各分类页
  let pic = await scan('/');
  if (pic) return pic;
  for (const g of CATEGORY_GROUPS) {
    for (const [, slug] of g.subs) {
      pic = await scan(`/cid/${slug}/`);
      if (pic) return pic;
    }
  }
  return '';
}

/** 列表卡片：article.post-card-item */
function parseList(html, base) {
  const out = [];
  const seen = new Set();
  const re = /<article[^>]*class="[^"]*post-card-item[^"]*"[\s\S]*?<\/article>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const block = m[0];
    const idM = block.match(/data-post-id="(\d+)"/i) || block.match(/href="\/post\/(\d+)\/?"/i);
    if (!idM || seen.has(idM[1])) continue;
    const id = idM[1];
    const hrefM = block.match(/href="(\/post\/\d+\/?)"/i);
    const imgM = block.match(/x-image-loader-url="([^"]+)"/i) || block.match(/<img[^>]+src="([^"]+)"/i);
    const altM = block.match(/<img[^>]+alt="([^"]*)"/i);
    // 标题：优先 img alt，其次 title 类元素，最后链接文本
    let title = decodeHtml(text(altM && altM[1]));
    if (!title) {
      const tM = block.match(/class="[^"]*(?:post-card-title|card-title|title)[^"]*"[^>]*>([^<]+)/i);
      if (tM) title = decodeHtml(text(tM[1]));
    }
    if (!title) {
      const aM = block.match(/<a[^>]+href="\/post\/\d+\/?"[^>]*>([^<]{2,200})/i);
      if (aM) title = decodeHtml(text(aM[1]));
    }
    if (!title) continue;
    seen.add(id);
    const pic = imgM ? text(imgM[1]) : '';
    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic ? absUrl(pic, base) : '',
      vod_remarks: '',
    });
  }
  // 兜底：没有 article 结构时用链接+图片配对
  if (!out.length) {
    const re2 = /<a[^>]+href="\/post\/(\d+)\/?"[^>]*>[\s\S]{0,400}?<img[^>]+(?:x-image-loader-url|data-src|src)="([^"]+)"[^>]*alt="([^"]*)"/gi;
    let m2;
    while ((m2 = re2.exec(String(html || '')))) {
      if (seen.has(m2[1])) continue;
      seen.add(m2[1]);
      out.push({ vod_id: m2[1], vod_name: decodeHtml(text(m2[3])) || `帖子 ${m2[1]}`, vod_pic: absUrl(text(m2[2]), base), vod_remarks: '' });
    }
  }
  return out;
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const html = await fetchHtml('/');
    const list = await fillCovers(parseList(html, SITE).slice(0, 60));
    log('info', `home class=${TOP_CLASSES.length} list=${list.length}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  let slug = String(p.categoryId || p.type_id || p.tid || '').trim();
  const sub = pickSub(p);
  if (sub) slug = sub;
  else if (/^group:/i.test(slug)) {
    const g = CATEGORY_GROUPS.find((x) => x.id === slug);
    slug = (g && g.subs[0]) ? g.subs[0][1] : '';
  }
  if (!slug) return home();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  try {
    const path = page > 1 ? `/cid/${slug}/page/${page}/` : `/cid/${slug}/`;
    let html;
    try { html = await fetchHtml(path); }
    catch (_) { html = await fetchHtml(`/cid/${slug}/`); }
    const list = await fillCovers(parseList(html, SITE));
    log('info', `category ${slug} page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: list.length, limit: 20, list };
  } catch (e) {
    log('error', `category ${slug} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 20, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    // 站点搜索：/search?keyword=xxx
    let html;
    for (const path of [
      `/search?keyword=${encodeURIComponent(kw)}${page > 1 ? `&page=${page}` : ''}`,
      `/search/${encodeURIComponent(kw)}${page > 1 ? `/page/${page}` : ''}/`,
    ]) {
      try { html = await fetchHtml(path); if (html && /post-card-item|href="\/post\/\d+/.test(html)) break; } catch (_) {}
    }
    const list = await fillCovers(parseList(html || '', SITE));
    log('info', `search "${kw}" page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: list.length, limit: 20, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const id = (raw.match(/\/post\/(\d+)/) || [])[1] || raw;
    const html = await fetchHtml(`/post/${id}/`);
    // 标题
    let title = '';
    const h1 = html.match(/<h1[^>]*>([\s\S]{1,200}?)<\/h1>/i);
    if (h1) title = decodeHtml(h1[1].replace(/<[^>]+>/g, '').trim());
    if (!title) {
      const ogt = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
      if (ogt) title = decodeHtml(ogt[1]);
    }
    if (!title) title = decodeHtml((html.match(/<title>([^<]+)/i) || [])[1] || '') || `帖子 ${id}`;
    // 封面
    // 【重要】详情页自身没有本片封面：og:image 是站点默认图 social-default.jpg，
    // 前几个 x-image-loader-url 是广告 gif。实测正确封面在列表卡片里，
    // 故从首页/分类页反查该 post 的卡片封面（列表页封面已验证正确）。
    let coverRaw = await findCoverFromLists(id);
    if (!coverRaw) {
      const picM = html.match(/<meta[^>]+property=["']og:image["'][^"']+content=["']([^"']+)["']/i);
      if (picM && !/social-default/i.test(picM[1])) coverRaw = picM[1];
    }
    const pic = coverRaw ? await resolveCover(absUrl(text(coverRaw), SITE)) : '';
    // DPlayer data-config（HTML 实体）里的 video.url
    let playUrl = '';
    const cfgM = html.match(/data-config="([^"]+)"/i);
    if (cfgM) {
      try {
        const cfg = JSON.parse(decodeHtml(cfgM[1]));
        const v = cfg && cfg.video;
        if (v && v.url) playUrl = String(v.url);
        // 也兼容 video_h265 等数组里的备用流
        if (!playUrl && Array.isArray(cfg.video_h265) && cfg.video_h265[0] && cfg.video_h265[0].url) {
          playUrl = String(cfg.video_h265[0].url);
        }
      } catch (_) {}
    }
    if (!playUrl) {
      const m3 = html.match(/"(https?:\/\/[^"]+\.m3u8[^"]*)"/i);
      if (m3) playUrl = m3[1].replace(/\\\//g, '/');
    }
    const eps = playUrl ? [{ name: '正片', playId: playUrl }] : [];
    log('info', `detail ${id} title=${title.slice(0, 40)} play=${playUrl ? 'yes' : 'no'}`);
    return {
      list: [{
        vod_id: id, vod_name: title, vod_pic: pic, vod_remarks: '',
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
      // 传的是 post id，回去详情取
      const id = (raw.match(/\/post\/(\d+)/) || [])[1] || raw;
      const html = await fetchHtml(`/post/${id}/`);
      const cfgM = html.match(/data-config="([^"]+)"/i);
      if (cfgM) {
        try {
          const cfg = JSON.parse(decodeHtml(cfgM[1]));
          if (cfg && cfg.video && cfg.video.url) url = String(cfg.video.url);
        } catch (_) {}
      }
      if (!url) {
        const m3 = html.match(/"(https?:\/\/[^"]+\.m3u8[^"]*)"/i);
        if (m3) url = m3[1].replace(/\\\//g, '/');
      }
    }
    if (!url) throw new Error('未取到 m3u8');
    log('info', `play url=${url.slice(0, 110)}`);
    // m3u8 实测裸请求即 200，不需要 Referer/Origin；空 header 避免网页端触发 OPTIONS 预检
    return { urls: [{ name: '正片', url }], flag: 'default', header: {}, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
