// @name 色花堂
// @author OmniBox
// @description 色花堂（18sht.com）：MacCMS 风格前台，HTML 卡片取列表，详情 div#mse[data-url] 取 m3u8 直链（parse=0）。封面 new2.qnlycc.cn AES 加密图内联 data URI（兼容 OK影视）。分类/搜索/分页/详情全通。v1.0.4 修"视频加载不出来"：playId 编码防 &auth_key 透传截断、补 legacy vod_play_from/vod_play_url、detail 入参兼容 video_id/vod_id。v1.0.6 修"视频加载不出来"：黑料图文详情路由 /{slug}/{id}/ + 播放器 .ql-video-mse、二级分类分页 /{route}/{N}/、列表过滤顶部"热门搜索"热榜污染、搜索翻页 /tag/{kw}/page/N/、play 补单值 url。
// @version 1.0.6
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/色花堂.js
// @dependencies axios, crypto
/**
 * ============ 色花堂（18sht.com）OmniBox 采集源 ============
 * 【站点事实（2026-11-26 实测）】
 *  - 首页 /；视频列表 /video/，分页 /video/page/N/，搜索 /video/search/{关键词}/。
 *  - 子分类 /video/hd/ /video/original/ /video/now-hot/ 等；标签 /tag/{词}/；黑料图文 /heiliao-chigua/。
 *  - 详情 /video/{id}/，播放器 <div id="mse" data-video="{id}" data-url="{m3u8}"
 *    data-url-hevc="{m3u8}" data-poster="{jpg}">。m3u8 带 auth_key，裸请求可播（AES-128）。
 *    注意 HTML 属性里是 &amp;，需解码为 &。
 *  - 列表卡片：<a href="/video/{id}/"> ... <img data-src="{new2.qnlycc...webp}"
 *    data-fallback-src="{pic.qnlycc...jpg?auth_key=...}" alt="{标题}"> ... <div>{时长}</div>。
 *  - 封面 new2.qnlycc.cn/*.webp 是 AES-128-CBC 加密图（同 51吃瓜/黑料网/91探花 图床），
 *    KEY=f5d965df75336270 IV=97b60394abc2fbe1，抓图解密后转 data URI（OK影视/UZN 都能显示）。
 *
 * 环境变量：
 *  SHT_HOST      站点基址，默认 https://18sht.com
 *  SHT_UA        自定义 UA
 *  SHT_TIMEOUT   单请求超时毫秒，默认 15000
 *  SHT_CACHE_TTL 缓存秒数，默认 300
 *  SHT_COVER_INLINE 封面内联开关，默认 1（设 0 关闭回退原 URL）
 */
const axios = require('axios');
const crypto = require('crypto');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[色花堂]';
const UA = String(process.env.SHT_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BASE = String(process.env.SHT_HOST || 'https://18sht.com').replace(/\/+$/, '');
const TIMEOUT = Math.max(5000, Number(process.env.SHT_TIMEOUT || 15000) || 15000);
const CACHE_TTL = Math.max(0, Number(process.env.SHT_CACHE_TTL || 300) || 300);
const COVER_INLINE = process.env.SHT_COVER_INLINE !== '0';
const COVER_CONCURRENCY = 4;
const COVER_KEY = Buffer.from(String(process.env.SHT_COVER_KEY || 'f5d965df75336270'), 'latin1');
const COVER_IV = Buffer.from(String(process.env.SHT_COVER_IV || '97b60394abc2fbe1'), 'latin1');

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function decodeHtml(s) {
  return String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
}
function clean(s) { return decodeHtml(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim(); }
function absUrl(u) { try { return new URL(String(u || '').trim(), BASE).href; } catch (_) { return ''; } }

// m3u8 直链带 &auth_key=... 长参数，宿主透传 playId 时易被截断。编码进 playId，play 直接解码直返。
// 【关键】分隔符用 '_' 不能用 '$'：legacy vod_play_url 按 '$' 拆「名称$地址」，playId 含 '$'
// （旧版 sht$xxx）会被宿主 split 截断成 'sht' → 解码失败 → "视频加载不出来"。base64 不含 '_'，安全。
function encodePlayId(url) { return 'sht_' + Buffer.from(JSON.stringify({ u: url })).toString('base64'); }
function decodePlayId(raw) {
  const s = String(raw || '').trim();
  let body = '';
  if (s.startsWith('sht_')) body = s.slice(4);
  else if (s.startsWith('sht$')) body = s.slice(4); // 兼容旧 playId
  else return '';
  try { const o = JSON.parse(Buffer.from(body, 'base64').toString('utf8')); return o && o.u ? o.u : ''; } catch (_) { return ''; }
}

async function fetchHtml(path) {
  const res = await axios.get(BASE + path, {
    timeout: TIMEOUT, validateStatus: () => true,
    headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: BASE + '/' },
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  if (Buffer.isBuffer(res.data)) return res.data.toString('utf-8');
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

// ===== 封面内联（new2.qnlycc AES 图 -> data URI）=====
function sniffImageType(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}
function decryptCover(buf) {
  const plain = sniffImageType(buf);
  if (plain) return { mime: plain, body: buf };
  try {
    const d = crypto.createDecipheriv('aes-128-cbc', COVER_KEY, COVER_IV);
    const out = Buffer.concat([d.update(buf), d.final()]);
    const mime = sniffImageType(out);
    if (mime) return { mime, body: out };
  } catch (_) {}
  return null;
}
const coverCache = new Map();
async function resolveCover(url) {
  if (!url || !COVER_INLINE || !/^https?:/i.test(url)) return url || '';
  if (coverCache.has(url)) return coverCache.get(url);
  try {
    const res = await axios.get(url, {
      timeout: 8000, responseType: 'arraybuffer', validateStatus: () => true,
      headers: { 'User-Agent': UA, Referer: BASE + '/' },
    });
    let buf = res.data;
    if (res.status === 200 && buf) {
      if (!Buffer.isBuffer(buf)) {
        if (buf.buffer && typeof buf.byteLength === 'number') buf = Buffer.from(buf.buffer, buf.byteOffset || 0, buf.byteLength);
        else if (Array.isArray(buf)) buf = Buffer.from(buf);
        else buf = Buffer.from(String(buf));
      }
      const dec = decryptCover(buf);
      if (dec && dec.body.length > 100) {
        const uri = `data:${dec.mime};base64,${dec.body.toString('base64')}`;
        coverCache.set(url, uri);
        return uri;
      }
    }
  } catch (_) {}
  coverCache.set(url, url);
  return url;
}
async function resolveCovers(list) {
  if (!COVER_INLINE || !Array.isArray(list) || !list.length) return list;
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const i = cursor++;
      const it = list[i];
      if (it && it.vod_pic) { try { it.vod_pic = await resolveCover(it.vod_pic); } catch (_) {} }
    }
  };
  await Promise.all(Array.from({ length: Math.min(COVER_CONCURRENCY, list.length) }, () => worker()));
  return list;
}

// ===== 列表解析（视频卡片）=====
function parseList(html) {
  const out = [];
  const seen = new Set();
  // 每个 <a href="/video/{id}/"> 卡片块
  const re = /<a[^>]*href="\/video\/(\d+)\/"[^>]*>([\s\S]{0,1200}?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const id = m[1];
    if (seen.has(id)) continue;
    const block = m[2];
    const img = block.match(/<img[^>]*>/i) || [''];
    const attrs = img[0];
    const alt = (attrs.match(/alt="([^"]*)"/i) || [])[1] || '';
    const name = clean(alt);
    if (!name || name.length < 2) continue;
    // 优先 new2 稳定图（webp），其次 data-src，再次 fallback
    const pic = decodeHtml((attrs.match(/data-src="([^"]+)"/i) || [])[1]
      || (attrs.match(/data-fallback-src="([^"]+)"/i) || [])[1] || '');
    const dur = clean((block.match(/<div[^>]*>(\d{1,2}:\d{2}(?::\d{2})?)<\/div>/i) || [])[1] || '');
    seen.add(id);
    out.push({ vod_id: id, vod_name: name, vod_pic: absUrl(pic), vod_remarks: dur });
  }
  return out;
}

// 分类严格对齐首页栏目（2026-11-26 实测首页 h2 区块 + 各区块"更多"链接）
// 每项 route 即站点真实路径，category() 直接请求该路径。
const CLASSES = [
  { type_id: 'heiliao-chigua', type_name: '黑料吃瓜爆料' },
  { type_id: 'video/now-month-hot', type_name: '推荐给您' },
  { type_id: 'video', type_name: '正在观看' },
  { type_id: 'video/new-update', type_name: '最近更新' },
  { type_id: 'tag/萝莉', type_name: '萝莉' },
  { type_id: 'tag/乱伦', type_name: '乱伦' },
  { type_id: 'tag/人妻', type_name: '人妻' },
  { type_id: 'tag/破处', type_name: '破处' },
  { type_id: 'tag/动漫', type_name: '动漫' },
  { type_id: 'tag/调教', type_name: '调教' },
  { type_id: 'tag/黑料', type_name: '吃瓜黑料' },
  { type_id: 'tag/内射', type_name: '内射' },
  { type_id: 'tag/巨乳', type_name: '巨乳' },
  { type_id: 'video/hd', type_name: '高清精选' },
  { type_id: 'video/original', type_name: '原创自拍' },
  { type_id: 'video/month-hot', type_name: '本月热门' },
  { type_id: 'moviesets', type_name: '精选合集' },
  { type_id: 'duanju/chengren-duanju', type_name: 'AI短剧' },
  { type_id: 'av', type_name: '日本AV' },
];

// 子分类筛选（仅对带多种排序/子栏目的大类提供；其余直接走 route）
const SUBCATEGORIES = {
  'video': [
    ['正在观看', 'video'], ['推荐给您', 'video/now-month-hot'], ['最近更新', 'video/new-update'],
    ['当前热门', 'video/now-hot'], ['高清精选', 'video/hd'], ['原创自拍', 'video/original'],
    ['本月热门', 'video/month-hot'], ['本月收藏', 'video/now-month-collect'], ['本月评论', 'video/now-month-comment'],
  ],
  'heiliao-chigua': [
    ['全部', 'heiliao-chigua'], ['今日吃瓜', 'heiliao-chigua/jinrichigua'],
    ['学生校园', 'heiliao-chigua/xueshengxiaoyuan'], ['明星黑料', 'heiliao-chigua/mingxingheiliao'],
    ['网红黑料', 'heiliao-chigua/wanghongheiliao'], ['吃瓜新闻', 'heiliao-chigua/chiguaxinwen'],
    ['每日大赛', 'heiliao-chigua/meiridasai'],
  ],
};
// 解析页面分页信息：兼容相对/绝对 URL。
// 注意：本站分页栏多为 JS 渲染，HTML 里通常只有 page/2 一个链接，无法据此得出总页数；
// 因此策略是「本页有数据 => 还有下一页」，并给一个足够大的上限，让宿主可以持续翻页。
const MAX_PAGES = 9999;
function parsePagination(html, currentPage, hasData, route) {
  let maxLink = 0;
  const res = [/href="(?:https?:\/\/[^"]*)?\/[^"]*?\/page\/(\d+)\//gi];
  // 二级路由的分页是 /{route}/{N}/（无 page 段），也要认
  if (route) {
    const esc = String(route).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    res.push(new RegExp(`href="(?:https?://[^"]*)?/${esc}/(\\d+)/"`, 'gi'));
  }
  for (const re of res) {
    let m;
    while ((m = re.exec(html))) { const n = Number(m[1]); if (n > maxLink) maxLink = n; }
  }
  if (!hasData) return { pagecount: currentPage, maxLink };
  const pagecount = Math.max(maxLink > currentPage ? maxLink : currentPage + 1, currentPage + 1);
  return { pagecount: Math.min(pagecount, MAX_PAGES), maxLink };
}

function buildCategoryFilters() {
  const f = {};
  for (const [id, subs] of Object.entries(SUBCATEGORIES)) {
    f[id] = [{ key: 'sub', name: '子分类', init: '', value: subs.map(([name, value]) => ({ name, value })) }];
  }
  return f;
}
function pickSub(params, categoryId) {
  const src = (params && (params.filters || params.extend || params.ext || params.filter)) || {};
  let v = src.sub ?? src['子分类'] ?? '';
  if (Array.isArray(v)) v = v[0];
  if (v && typeof v === 'object') v = v.value ?? v.v ?? '';
  return String(v || '').trim();
}

// 进程内缓存
const mem = new Map();
function memGet(k, ttl) { const v = mem.get(k); if (v && Date.now() - v.t < ttl) return v.d; return null; }
function memSet(k, d) { mem.set(k, { t: Date.now(), d }); }
async function cacheGet(k) { try { const v = await OmniBox.getCache(`${PREFIX}:${k}`); return typeof v === 'string' ? JSON.parse(v) : v; } catch (_) { return null; } }
async function cacheSet(k, d, ttl) { try { await OmniBox.setCache(`${PREFIX}:${k}`, JSON.stringify(d), ttl); } catch (_) {} }

// ============ 五方法 ============
async function home(params, context) {
  log('info', `home 入口 from=${(context && context.from) || 'web'}`);
  try {
    let list = memGet('home:list', 5 * 60 * 1000);
    if (!list) { const c = await cacheGet('home'); if (c && c.length) list = c; }
    if (!list) {
      list = parseList(await fetchHtml('/video/'));
      if (list.length) { memSet('home:list', list); await cacheSet('home', list, CACHE_TTL); }
    }
    await resolveCovers(list);
    const filters = buildCategoryFilters();
    log('info', `home 返回 class=${CLASSES.length} list=${list.length} filters=${Object.keys(filters).length}`);
    return { class: CLASSES, list, filters };
  } catch (e) { log('error', `home 失败: ${e.message}`); return { class: [], list: [] }; }
}

// 通用文章卡片解析（黑料/短剧/小说等图文分类：a[href=/{slug}/{数字}/] + 文本/图片）
function parseArticleList(html, slug) {
  const out = [];
  const seen = new Set();
  // 支持两类详情路径：/{slug}/{数字}/（黑料、小说）与 /{slug}/drama-{数字}/（AI短剧）
  // 【关键】页面顶部「热门搜索」也用 /{slug}/{id}/ 链接，裸匹配 href 会把热榜插到列表最前
  //（用户点到的就是热榜那条）。只认真实列表卡片：锚点后 1800 字符内必须有 post-item 卡片。
  const re = new RegExp(`<a[^>]*href="/${slug}/(?:drama-)?(\\d+)/"[^>]*>`, 'gi');
  let m;
  while ((m = re.exec(html))) {
    const id = m[1];
    if (seen.has(id)) continue;
    const block = html.slice(m.index, m.index + 1800);
    if (!/post-item|post-item-title/.test(block)) continue;
    const tm = block.match(/post-item-title[^>]*>([\s\S]{0,200}?)<\/h2>/i)
      || block.match(/<img[^>]*alt="([^"]*)"/i);
    let name = clean(tm ? tm[1] : '');
    if (!name) name = clean(block.replace(/<[^>]*>/g, ' ')).slice(0, 80);
    if (!name || name.length < 3) continue;
    const pic = decodeHtml((block.match(/(?:data-src|data-fallback-src|data-original|src)="([^"]+)"/i) || [])[1] || '');
    seen.add(id);
    out.push({ vod_id: `${slug}:${id}`, vod_name: name.slice(0, 80), vod_pic: pic ? absUrl(pic) : '', vod_remarks: '' });
  }
  return out;
}

// 分页 URL 因路由层级不同：一级 /video/page/N/、二级 /video/hd/N/（/video/hd/page/N/ 会 404）、
// 标签 /tag/xx/page/N/。按候选顺序试，404 换另一种，避免整类翻页 404。
async function fetchCategoryHtml(route, page) {
  if (page <= 1) return fetchHtml(`/${route}/`);
  const segs = route.split('/').filter(Boolean);
  const cands = (route.startsWith('tag/') || segs.length <= 1)
    ? [`/${route}/page/${page}/`, `/${route}/${page}/`]
    : [`/${route}/${page}/`, `/${route}/page/${page}/`];
  let lastErr = null;
  for (const p of cands) {
    try { return await fetchHtml(p); } catch (e) { lastErr = e; log('info', `分页候选失败 ${p}: ${e.message}`); }
  }
  throw lastErr || new Error('分页失败');
}

async function category(params, context) {
  const rawId = String((params && (params.categoryId ?? params.t ?? params.id ?? params.type_id)) || '').replace(/^\/+|\/+$/g, '');
  const page = Math.max(1, Number((params && (params.page ?? params.pg)) || 1) || 1);
  const sub = pickSub(params, rawId);
  log('info', `category 入口 id=${rawId} sub=${sub} page=${page}`);
  if (!rawId) return { page: 1, pagecount: 0, total: 0, list: [] };
  try {
    // 目标路径：优先 filters.sub，否则直接用 categoryId（CLASSES 的 type_id 本身就是站点真实路径）
    const route = sub || rawId;
    const html = await fetchCategoryHtml(route, page);
    let list = parseList(html);
    // 视频卡片为空时，尝试图文文章卡片（黑料/短剧/小说）
    if (!list.length) {
      const seg = route.split('/')[0];
      list = parseArticleList(html, seg);
    }
    // AV 等纯导航页无任何内容卡片：回退视频推荐列表，避免空页
    if (!list.length && (route.startsWith('av/') || route === 'av')) {
      list = parseList(await fetchHtml('/video/'));
      log('info', `[category] ${route} 无内容卡片，回退视频推荐 ${list.length} 条`);
    }
    await resolveCovers(list);
    const pg = parsePagination(html, page, list.length > 0, route);
    log('info', `category 返回 id=${rawId} route=${route} page=${page} list=${list.length} pagecount=${pg.pagecount}`);
    return { page, pagecount: pg.pagecount, total: list.length, list, filters: { [rawId]: buildCategoryFilters()[rawId] || [] } };
  } catch (e) { log('error', `category 失败: ${e.message}`); return { page, pagecount: 0, total: 0, list: [] }; }
}

async function search(params, context) {
  const kw = String((params && (params.keyword ?? params.kw ?? params.wd ?? params.search)) || '').trim();
  const page = Math.max(1, Number((params && (params.page ?? params.pg)) || 1) || 1);
  log('info', `search 入口 kw=${kw} page=${page}`);
  if (!kw) return { page: 1, pagecount: 0, total: 0, list: [] };
  try {
    const ekw = encodeURIComponent(kw);
    // 搜索结果的翻页在站点上是 /tag/{kw}/page/N/（/video/search/{kw}/page/N/ 会 404，
    // /video/search/{kw}/N/ 只是第 1 页的副本）。按候选顺序试。
    const cands = page <= 1
      ? [`/video/search/${ekw}/`]
      : [`/tag/${ekw}/page/${page}/`, `/video/search/${ekw}/page/${page}/`, `/video/search/${ekw}/${page}/`];
    let html = '';
    let lastErr = null;
    for (const p of cands) {
      try { html = await fetchHtml(p); break; } catch (e) { lastErr = e; log('info', `搜索分页候选失败 ${p}: ${e.message}`); }
    }
    if (!html) throw lastErr || new Error('搜索失败');
    const list = parseList(html);
    await resolveCovers(list);
    const pg = parsePagination(html, page, list.length > 0, `tag/${ekw}`);
    log('info', `search 返回 kw=${kw} list=${list.length} pagecount=${pg.pagecount}`);
    return { page, pagecount: pg.pagecount, total: list.length, list };
  } catch (e) { log('error', `search 失败: ${e.message}`); return { page: 1, pagecount: 0, total: 0, list: [] }; }
}

async function detail(params, context) {
  const vid = String((params && (params.videoId ?? params.video_id ?? params.vod_id ?? params.id ?? params.ids)) || '').trim();
  log('info', `detail 入口 vid=${vid}`);
  if (!vid) return { list: [] };
  try {
    // 短剧：vod_id 形如 duanju:163 -> /duanju/drama-163/，播放地址在分集页 JSON-LD contentUrl
    if (vid.startsWith('duanju:')) {
      const num = vid.slice(7);
      const seriesHtml = await fetchHtml(`/duanju/drama-${num}/`);
      const ld = (seriesHtml.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i) || [])[1] || '';
      let meta = {};
      try { meta = JSON.parse(ld); } catch (_) {}
      const title = clean(meta.name || '');
      const pic = text(meta.image || '');
      const desc = clean(meta.description || '');
      // 分集链接
      const eps = [...new Set((seriesHtml.match(new RegExp(`/duanju/drama-${num}/(\\d+)/`, 'g')) || []))];
      const episodes = [];
      for (const p of eps.slice(0, 60)) {
        const m = p.match(new RegExp(`/duanju/drama-${num}/(\\d+)/`));
        if (!m) continue;
        const epNum = m[1];
        try {
          const epHtml = await fetchHtml(`/duanju/drama-${num}/${epNum}/`);
          const epLd = (epHtml.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i) || [])[1] || '';
          const epMeta = JSON.parse(epLd);
          if (epMeta.contentUrl) episodes.push({ name: `第${epNum}集`, playId: encodePlayId(text(epMeta.contentUrl)) });
        } catch (_) {}
      }
      let finalPic = pic;
      if (pic) { try { finalPic = await resolveCover(pic); } catch (_) {} }
      const sources = episodes.length ? [{ name: '默认线路', episodes }] : [];
      log('info', `detail(短剧) 返回 vid=${vid} eps=${episodes.length}`);
      return { list: [{ vod_id: vid, vod_name: title, vod_pic: finalPic, vod_content: desc, type_name: 'AI短剧',
        vod_play_sources: sources.length ? sources : undefined,
        vod_play_from: sources.length ? '默认线路' : '',
        vod_play_url: episodes.map(e => `${e.name}$${e.playId}`).join('#'),
      }] };
    }
    // 图文（黑料）详情路由是 /{slug}/{id}/（vod_id 形如 heiliao-chigua:1891773638），
    // 视频详情是 /video/{id}/。两者播放器标签不同：视频 div#mse，图文 div.ql-video-mse。
    const artMatch = vid.match(/^([a-z0-9-]+):(\d+)$/i);
    const detailPath = artMatch ? `/${artMatch[1]}/${artMatch[2]}/` : `/video/${vid}/`;
    const html = await fetchHtml(detailPath);
    // 播放器标签：优先 id="mse"，再退任意带 data-url 的标签（图文 ql-video-mse）
    const mse = html.match(/<div[^>]*id="mse"[^>]*>/i) || html.match(/<div[^>]*data-url="[^"]+"[^>]*>/i) || [];
    const tag = mse[0] || '';
    const attr = (name) => decodeHtml((tag.match(new RegExp(`data-${name}="([^"]*)"`, 'i')) || [])[1] || '');
    const urlMain = attr('url');
    const urlHevc = attr('url-hevc');
    let poster = attr('poster');
    if (!poster) poster = decodeHtml((html.match(/property="og:image"[^>]*content="([^"]+)"/i) || [])[1] || '');
    // 标题
    const title = clean((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]
      || (html.match(/<title>([^<]*)/i) || [])[1] || '').split(/[-|]/)[0];
    // 简介
    const desc = clean((html.match(/class="[^"]*(?:vod_content|video-desc|description)[^"]*"[^>]*>([\s\S]*?)<\/div>/i) || [])[1] || '');
    const sources = [];
    if (urlMain) sources.push({ name: '主线路', episodes: [{ name: '正片', playId: encodePlayId(urlMain) }] });
    if (urlHevc && urlHevc !== urlMain) sources.push({ name: 'H265', episodes: [{ name: '正片', playId: encodePlayId(urlHevc) }] });
    let finalPic = poster;
    if (poster) { try { finalPic = await resolveCover(poster); } catch (_) {} }
    const item = {
      vod_id: vid, vod_name: title, vod_pic: finalPic, vod_content: desc,
      type_name: '', vod_play_sources: sources.length ? sources : undefined,
      // legacy 双写：部分宿主/端只读 vod_play_from + vod_play_url，缺它就不显示线路 → "视频加载不出来"
      vod_play_from: sources.map(s => s.name).join('$$$'),
      vod_play_url: sources.map(s => s.episodes.map(e => `${e.name}$${e.playId}`).join('#')).join('$$$'),
    };
    log('info', `detail 返回 vid=${vid} title=${title.slice(0, 20)} sources=${sources.length}`);
    return { list: [item] };
  } catch (e) { log('error', `detail 失败: ${e.message}`); return { list: [] }; }
}

async function play(params, context) {
  const flag = String((params && params.flag) || '色花堂');
  const raw = String((params && (params.playId ?? params.url ?? params.id)) || '').trim();
  log('info', `play 入口 flag=${flag} url=${raw.slice(0, 80)}`);
  const header = { 'User-Agent': UA, Referer: BASE + '/', Origin: BASE };
  if (!raw) return { url: '', urls: [], flag, header, parse: 0 };
  try {
    // 优先解码 detail 编码的 playId，避免长 &auth_key URL 经宿主透传被截断
    const decoded = decodePlayId(raw);
    const url = decodeHtml(decoded || raw);
    const parse = /\.(m3u8|mp4)(\?|$)/i.test(url) ? 0 : 1;
    log('info', `play 输出 parse=${parse} decoded=${!!decoded} url=${url.slice(0, 80)}`);
    return { url, urls: [{ name: '正片', url }], flag, header, parse };
  } catch (e) { log('error', `play 失败: ${e.message}`); return { url: '', urls: [], flag, header, parse: 0 }; }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
