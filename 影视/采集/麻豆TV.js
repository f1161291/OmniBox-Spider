// @name 麻豆TV
// @author omnibox-spider
// @description 麻豆TV（maduotv.cc，maduotv.com 已失效）OmniBox 采集源：自研 tp4 模板（纯 SSR HTML，无列表 API）。分类 /category/cate{id}/{page}/（20 条/页，pagecount 由分页控件最大页码推出）、搜索 /search/{kw}/{page}/、详情 /video/{id}/ 内嵌 window.__ARCHIVE_PLAYER__（rawPath + cdnLine 拼 m3u8，AES-128 key 同源 /keyhome/video.key，m3u8 直链 parse=0）、cdn_lines 多线路探测兜底；封面图床 53terg.oshaeo.com 直出
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/麻豆TV.js
// @dependencies axios

/**
 * ============ 麻豆TV（maduotv.cc）OmniBox 采集源 ============
 *
 * 【站点事实（2026-12-15 实测，改代码前先读这段）】
 *  0) 用户给的 www.maduotv.com 已死：A 记录 191.218.200.82，443 TCP 可连但 TLS 握手被 reset
 *     （curl 000 / openssl errno=104），外部代理返 521。同品牌站 **maduotv.cc** 完全可用，
 *     页脚写明「海外永久地址 https://maduotv.cc」。本脚本默认 HOST=maduotv.cc，可用环境变量覆盖。
 *  1) 全站自研 tp4 模板，纯 SSR HTML，没有 /api 列表接口（只有 /api/ip-region、/api/plausible）。
 *  2) 路由：
 *       首页      /                              ← 只有 11 个 swiper 轮播视频，无卡片流
 *       分类      /category/cate{n}/             ← 第 1 页
 *                 /category/cate{n}/{page}/      ← 第 2 页起（?page= 无效！）
 *       搜索      /search/{kw}/  与 /search/{kw}/{page}/
 *       详情      /video/{id}/
 *       标签      /tag/{name}/
 *     cate5 只有 1 页（/category/cate5/2/ 显示「暂无数据」）；cate6 有 398 页、每页 20 条。
 *  3) 分类导航在首页 `.tp4-menu-item[href="/category/cateX/"]`，aria-label 形如
 *     `国产AV-/category/cate6/`，取 `-/category` 前那段就是分类名。
 *  4) 列表卡片：
 *       <li class="tp4-section-content__item">           ← 广告是 tp4-section-content__item tp4-module-ad
 *         <a href="/video/{id}/" aria-label="标题-id" ...>
 *           <img data-src="{封面}">                     ← 真图在 data-src（data-cover 是 loading.jpg 占位）
 *           <div class="tp4-item-preview" data-plink="/xxx.m3u8">   ← 预览链，不是正片
 *           <span class="tp4-duration">37:45</span>
 *           <h3 class="text-truncate">标题</h3>
 *           <span class="tp4-eye">55</span>
 *           <span class="tp4-tag-item"><span aria-label="国产">国产</span></span>
 *     ⚠️ 必须过滤 tp4-module-ad，否则混进「同城约炮 / 迷情春药」等站外广告。
 *  5) 分页控件 `nav#pagination-nav ul.tp4-pagination`，页码链接是 `<a class="tp4-page-link" href="...">N</a>`，
 *     取最大数字即 pagecount；页面不显示 total，total 按 pagecount*20 估算。
 *  6) 【播放·核心】详情页 `<script>window.__ARCHIVE_PLAYER__ = {...}</script>`：
 *       rawPath  如 /video/2024-09-20/18/1837080599141036032/8ac5991e...m3u8
 *       cdnLine  如 https://53terg.oshaeo.com
 *     真实地址 = cdnLine + rawPath（前端 App.replaceCdn(raw) 就是把 host 换成 cdnLine）。
 *     同页还有 `var cdn_lines = '[{"cdnLine":"https://3terf.oshaeo.com","cdnName":"播放线路04"},...]'`
 *     备用线路，本脚本按顺序探测哪条能返回 #EXTM3U。
 *     实测 m3u8 200 application/vnd.apple.mpegurl，内含
 *       #EXT-X-KEY:METHOD=AES-128,URI="/keyhome/video.key",IV=0x...
 *     key 与 m3u8 同源（https://{cdn}/keyhome/video.key 200 / 16 字节），ts 在 cloudfront，
 *     无 Referer 校验 → 直接 parse=0 交给播放器。
 *  7) 封面图床 53terg.oshaeo.com/image/... 返回 content-type: text/base64.jpg 但字节是 PNG，
 *     200 / 187KB，带 access-control-allow-origin: *，直链可用，无需内联。
 *  8) 详情页信息区：h1.only-pc 标题；og:image / player.posterImg 封面；
 *     meta[name=description] 简介；.tp4-vd-tags a[aria-label] 标签；
 *     .tp4-topic-name 系列（对应 /category/cateX/）；JSON-LD datePublished 日期。
 *     详情页没有时长字段，单视频无分集（一集=正片）。
 *
 * 环境变量：
 *  MADUOTV_HOST     站点基址，默认 https://maduotv.cc
 *  MADUOTV_UA       自定义 UA
 *  MADUOTV_TIMEOUT  单请求超时毫秒，默认 15000
 *  MADUOTV_RETRY    失败重试次数，默认 2
 */
const axios = require('axios');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[麻豆TV]';
const HOST = String(process.env.MADUOTV_HOST || 'https://maduotv.cc').replace(/\/+$/, '');
const UA = String(process.env.MADUOTV_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const TIMEOUT = Math.max(5000, Number(process.env.MADUOTV_TIMEOUT || 15000) || 15000);
const RETRY = Math.max(1, Number(process.env.MADUOTV_RETRY || 2) || 2);
const PAGE_SIZE = 20; // 站点每页固定 20 条

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) {
  try { process.stderr.write(`[${level}] ${PREFIX} ${msg}\n`); } catch (_) {}
  try {
    if (OmniBox && typeof OmniBox.log === 'function') Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {});
  } catch (_) {}
}
function text(v) { return v == null ? '' : String(v).trim(); }
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base || HOST).href; } catch (_) { return ''; } }

/* ---------------- HTML 实体解码（只用于抽取出来的文本） ---------------- */
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', emsp: ' ', ensp: ' ', '#039': "'", '#39': "'" };
function decodeEntities(s) {
  if (!s) return '';
  return String(s).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+|#039|#39);/g, (m, ent) => {
    if (ent.charAt(0) === '#') {
      const hex = ent.charAt(1) === 'x' || ent.charAt(1) === 'X';
      const n = parseInt(hex ? ent.slice(2) : ent.slice(1), hex ? 16 : 10);
      if (Number.isFinite(n) && n >= 0 && n <= 0x10ffff) {
        try { return String.fromCodePoint(n); } catch (_) { return m; }
      }
      return m;
    }
    const v = NAMED[ent.toLowerCase()];
    return v === undefined ? m : v;
  });
}
function clean(s) { return decodeEntities(text(s)).replace(/[\u00a0\u200b]/g, ' ').replace(/\s+/g, ' ').trim(); }
function stripTags(s) { return clean(String(s || '').replace(/<[^>]+>/g, ' ')); }

/* ---------------- 抓取 ---------------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};
async function fetchHtml(pathname, opt) {
  const o = opt || {};
  const url = /^https?:\/\//i.test(pathname) ? pathname : `${HOST}${pathname}`;
  let lastErr = null;
  for (let i = 1; i <= RETRY; i++) {
    try {
      const res = await axios.get(url, {
        timeout: TIMEOUT,
        headers: { ...HEADERS, Referer: `${HOST}/` },
        validateStatus: () => true,
        responseType: o.responseType || 'text',
        maxRedirects: 5,
      });
      if (res.status === 200 && res.data) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (e) { lastErr = e; }
    if (i < RETRY) await sleep(800 * i);
  }
  throw new Error(`${lastErr ? lastErr.message : '抓取失败'} @ ${url}`);
}

/* ---------------- 属性抽取 ---------------- */
function attr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i');
  const m = String(tag || '').match(re);
  return m ? (m[2] !== undefined ? m[2] : m[3]) : '';
}

/* ---------------- 列表解析 ---------------- */
/**
 * 解析列表 HTML → { list, pagecount }
 * 卡片按 `<li class="tp4-section-content__item` 切块，跳过 tp4-module-ad 广告块。
 */
function parseList(html) {
  const src = String(html || '');
  const parts = src.split(/<li[^>]*class="[^"]*tp4-section-content__item[^"]*"[^>]*>/i);
  const list = [];
  const seen = new Set();
  for (let i = 1; i < parts.length; i++) {
    const block = parts[i];
    // 广告块：class 带 tp4-module-ad，或链接不是 /video/
    if (/^[\s\S]{0,200}tp4-module-ad/i.test(block)) continue;
    const a = block.match(/<a\b[^>]*href="\/video\/(\d+)\/"[^>]*>/i);
    if (!a) continue;
    const id = a[1];
    if (seen.has(id)) continue;
    // 只取本卡片到下一个 li 之前的内容，避免跨卡片串数据
    const seg = block.slice(0, Math.min(block.length, 4000));
    const img = seg.match(/<img\b[^>]*>/i);
    let pic = img ? (attr(img[0], 'data-src') || attr(img[0], 'src')) : '';
    if (!pic || /loading\.jpg|loading\.png|empty\.png/i.test(pic)) pic = '';
    const titleFromAria = clean(attr(a[0], 'aria-label') || '').replace(new RegExp(`-${id}$`), '').trim();
    const h3 = seg.match(/<h3[^>]*class="[^"]*text-truncate[^"]*"[^>]*>([\s\S]*?)<\/h3>/i);
    const title = (h3 ? stripTags(h3[1]) : '') || titleFromAria || `视频 ${id}`;
    const dur = seg.match(/<span[^>]*class="[^"]*tp4-duration[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const eye = seg.match(/<span[^>]*class="[^"]*tp4-eye[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const tags = [];
    const reTag = /<span[^>]*aria-label="([^"]+)"[^>]*>/gi;
    let tm;
    while ((tm = reTag.exec(seg)) !== null) {
      const t = clean(tm[1]);
      if (t && !tags.includes(t)) tags.push(t);
    }
    seen.add(id);
    list.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic ? absUrl(pic) : '',
      vod_remarks: [dur ? clean(dur[1]) : '', eye ? clean(eye[1]) : ''].filter(Boolean).join(' · '),
      vod_content: tags.length ? `标签：${tags.join(' / ')}` : '',
    });
  }
  // 分页：取分页控件里页码链接的最大数字
  let pagecount = 1;
  const nav = src.match(/<nav[^>]*id="pagination-nav"[^>]*>([\s\S]*?)<\/nav>/i);
  const scope = nav ? nav[1] : '';
  const nums = [];
  const reNum = /<a[^>]*class="[^"]*tp4-page-link[^"]*"[^>]*>(\d+)<\/a>/gi;
  let nm;
  while ((nm = reNum.exec(scope)) !== null) nums.push(Number(nm[1]));
  if (!nums.length && scope) {
    // 当前页是 <span>1</span> 时没有数字链接 → 单页
    pagecount = 1;
  } else if (nums.length) {
    pagecount = Math.max(...nums);
  }
  // 没有分页控件时，若列表满页则至少 2 页
  if (!nav && list.length >= PAGE_SIZE) pagecount = 2;
  return { list, pagecount };
}

/** 首页只有 swiper 轮播：<a class="swiper-slide" href="/video/{id}/" aria-label="标题-id"><img data-src="{封面}"></a> */
function parseSwiper(html) {
  const src = String(html || '');
  const out = [];
  const seen = new Set();
  const re = /<a[^>]*class="[^"]*swiper-slide[^"]*"[^>]*href="\/video\/(\d+)\/"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    const id = m[1];
    if (seen.has(id)) continue;
    const inner = m[2];
    const img = inner.match(/<img\b[^>]*>/i);
    let pic = img ? (attr(img[0], 'data-src') || attr(img[0], 'src')) : '';
    if (/loading\.jpg|loading\.png|empty\.png/i.test(pic)) pic = '';
    const fullAria = clean(attr(m[0], 'aria-label') || '').replace(new RegExp(`-${id}$`), '').trim();
    const title = (img ? clean(attr(img[0], 'alt')) : '') || fullAria || `视频 ${id}`;
    seen.add(id);
    out.push({ vod_id: id, vod_name: title, vod_pic: pic ? absUrl(pic) : '', vod_remarks: '', vod_content: '' });
  }
  return out;
}

/** 分类导航：<a class="tp4-menu-item" href="/category/cate6/" aria-label="国产AV-/category/cate6/">国产AV</a> */
function parseCats(html) {
  const src = String(html || '');
  const out = [];
  const seen = new Set();
  const re = /<a[^>]*href="\/category\/cate(\d+)\/"[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    const id = m[1];
    if (seen.has(id)) continue;
    let name = clean(m[2]).replace(/-\/category\/cate\d+\/$/, '').trim();
    if (!name) name = stripTags(m[3]);
    if (!name) continue;
    seen.add(id);
    out.push({ type_id: `cate${id}`, type_name: name });
  }
  return out;
}

/* ---------------- 参数拾取 ---------------- */
function pickPage(p) {
  const n = Number((p && (p.page || p.pageNum || p.pg)) || 1);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}
function pickCateId(p) {
  let cid = String((p && (p.categoryId || p.type_id || p.tid || p.id)) || '').trim();
  if (!cid) cid = 'cate6';
  const m = cid.match(/cate(\d+)/i) || cid.match(/^(\d+)$/);
  if (m) return `cate${m[1]}`;
  return 'cate6';
}
function emptyPage(page) { return { page: page || 1, pagecount: 0, total: 0, limit: 0, list: [] }; }

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const html = (await fetchHtml('/')).data;
    const cats = parseCats(html);
    // 首页只有 swiper 轮播（11 条），没有卡片流
    const list = parseSwiper(html);
    log('info', `home class=${cats.length} list=${list.length}`);
    return { class: cats, filters: {}, list: list.slice(0, 120) };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: [], filters: {}, list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const cid = pickCateId(p);
  const page = pickPage(p);
  try {
    const path = page > 1 ? `/category/${cid}/${page}/` : `/category/${cid}/`;
    const res = parseList((await fetchHtml(path)).data);
    const total = res.pagecount > 0 ? res.pagecount * PAGE_SIZE : res.list.length;
    log('info', `category ${cid} page=${page}/${res.pagecount} list=${res.list.length} total≈${total}`);
    return { page, pagecount: res.pagecount, total, limit: PAGE_SIZE, list: res.list };
  } catch (e) {
    log('error', `category ${cid} page=${page} ${e.message}`);
    return emptyPage(page);
  }
}

async function search(params) {
  const p = params || {};
  const kw = clean(p.keyword || p.wd || p.q || p.key || '');
  if (!kw) return emptyPage(1);
  const page = pickPage(p);
  try {
    const enc = encodeURIComponent(kw);
    const path = page > 1 ? `/search/${enc}/${page}/` : `/search/${enc}/`;
    const res = parseList((await fetchHtml(path)).data);
    const total = res.pagecount > 0 ? res.pagecount * PAGE_SIZE : res.list.length;
    log('info', `search "${kw}" page=${page}/${res.pagecount} list=${res.list.length} total≈${total}`);
    return { page, pagecount: res.pagecount, total, limit: PAGE_SIZE, list: res.list };
  } catch (e) {
    log('error', `search ${kw} page=${page} ${e.message}`);
    return emptyPage(page);
  }
}

/* ---------------- 详情页解析 ---------------- */
/** 平衡括号扫描，从 html 中抠出 window.__ARCHIVE_PLAYER__ = {...} */
function parsePlayerCfg(html) {
  const src = String(html || '');
  const i = src.indexOf('__ARCHIVE_PLAYER__');
  if (i < 0) return null;
  const eq = src.indexOf('=', i);
  const start = src.indexOf('{', eq);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let j = start; j < src.length; j++) {
    const c = src[j];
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
  try { return JSON.parse(src.slice(start, end)); } catch (_) { return null; }
}

/** var cdn_lines = '[...]'; → 数组 */
function parseCdnLines(html) {
  const src = String(html || '');
  const m = src.match(/cdn_lines\s*=\s*'([\s\S]*?)'\s*;/);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[1]);
    return Array.isArray(arr) ? arr.filter((x) => x && x.cdnLine) : [];
  } catch (_) { return []; }
}

/** 详情页 JSON-LD 第一个块 */
function parseLd(html) {
  const m = String(html || '').match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (_) { return null; }
}

/** 从详情页 HTML 提取标题/封面/简介/标签/系列/日期/播放配置 */
function parseDetail(html, id) {
  const src = String(html || '');
  const cfg = parsePlayerCfg(src);
  const lines = parseCdnLines(src);
  const ld = parseLd(src) || {};
  const title = (() => {
    const h1 = src.match(/<h1[^>]*class="[^"]*only-pc[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1 && stripTags(h1[1])) return stripTags(h1[1]);
    const h2 = src.match(/<h2[^>]*class="[^"]*tp4-detail-title[^"]*"[^>]*>([\s\S]*?)<\/h2>/i);
    if (h2 && stripTags(h2[1])) return stripTags(h2[1]);
    return clean(ld.headline || '') || `视频 ${id}`;
  })();
  const meta = (name) => {
    const m = src.match(new RegExp(`<meta[^>]*name="${name}"[^>]*content="([^"]*)"`, 'i'))
      || src.match(new RegExp(`<meta[^>]*content="([^"]*)"[^>]*name="${name}"`, 'i'));
    return m ? clean(m[1]) : '';
  };
  const og = (prop) => {
    const m = src.match(new RegExp(`<meta[^>]*property="${prop}"[^>]*content="([^"]*)"`, 'i'))
      || src.match(new RegExp(`<meta[^>]*content="([^"]*)"[^>]*property="${prop}"`, 'i'));
    return m ? clean(m[1]) : '';
  };
  const pic = og('og:image') || (cfg && cfg.posterImg) || '';
  const desc = meta('description') || og('og:description') || '';
  const tags = [];
  const tBlock = src.match(/<div[^>]*class="[^"]*tp4-vd-tags[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (tBlock) {
    const re = /<a[^>]*aria-label="([^"]+)"[^>]*>/gi;
    let m;
    while ((m = re.exec(tBlock[1])) !== null) {
      const t = clean(m[1]);
      if (t && !tags.includes(t)) tags.push(t);
    }
  }
  const seriesM = src.match(/<span[^>]*class="[^"]*tp4-topic-name[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  const series = seriesM ? stripTags(seriesM[1]) : '';
  const date = clean(ld.datePublished || (ld.video && ld.video.uploadDate) || '');
  const eyeM = src.match(/<button[^>]*class="[^"]*tp4-eye2[^"]*"[^>]*>([\s\S]*?)<\/button>/i);
  const views = eyeM ? stripTags(eyeM[1]) : '';
  return { cfg, lines, title, pic, desc, tags, series, date, views };
}

async function detail(params) {
  const p = typeof params === 'string' ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  const idm = raw.match(/(\d+)/);
  if (!idm) return { list: [] };
  const vid = idm[1];
  try {
    const html = (await fetchHtml(`/video/${vid}/`)).data;
    const d = parseDetail(html, vid);
    const cfg = d.cfg || {};
    const eps = [];
    if (cfg.rawPath) {
      eps.push({ name: '正片', playId: `${HOST}/video/${vid}/` });
    }
    const desc = [
      d.series ? `系列：${d.series}` : '',
      d.tags.length ? `标签：${d.tags.join(' / ')}` : '',
      d.date ? `日期：${d.date}` : '',
      d.views ? `播放：${d.views}` : '',
      d.desc || '',
    ].filter(Boolean).join('\n');
    const item = {
      vod_id: vid,
      vod_name: d.title,
      vod_pic: d.pic ? absUrl(d.pic) : '',
      vod_content: desc,
      type_name: d.series || '',
      vod_remarks: d.views ? `播放 ${d.views}` : '',
      vod_year: (d.date.match(/(\d{4})/) || [])[1] || '',
      vod_play_from: '麻豆线路',
      vod_play_url: eps.length ? `正片$${eps[0].playId}` : '',
      vod_play_sources: eps.length ? [{ name: '麻豆线路', episodes: eps }] : undefined,
    };
    log('info', `detail ${vid} name=${d.title.slice(0, 30)} eps=${eps.length} rawPath=${(cfg.rawPath || '').slice(0, 50)} cdn=${cfg.cdnLine || ''} lines=${d.lines.length}`);
    return { list: [item] };
  } catch (e) {
    log('error', `detail ${vid} ${e.message}`);
    return { list: [] };
  }
}

/* ---------------- 播放 ---------------- */
/** 拼 m3u8 候选：cfg.cdnLine + rawPath，再补 cdn_lines 里的备用线路 */
function buildCandidates(cfg, lines) {
  const rawPath = text(cfg && cfg.rawPath);
  if (!rawPath) return [];
  const out = [];
  const add = (u) => { const s = text(u); if (s && !out.includes(s)) out.push(s); };
  if (/^https?:\/\//i.test(rawPath)) {
    add(rawPath);
  } else {
    if (cfg && cfg.cdnLine) add(String(cfg.cdnLine).replace(/\/+$/, '') + '/' + rawPath.replace(/^\/+/, ''));
    for (const l of (lines || [])) {
      add(String(l.cdnLine).replace(/\/+$/, '') + '/' + rawPath.replace(/^\/+/, ''));
    }
  }
  return out;
}

async function probeM3u8(url) {
  try {
    const res = await axios.get(url, {
      timeout: Math.min(TIMEOUT, 10000),
      headers: { ...HEADERS, Referer: `${HOST}/`, Accept: '*/*' },
      validateStatus: () => true,
      responseType: 'text',
      maxRedirects: 5,
    });
    const body = String(res.data || '');
    const ok = res.status === 200 && (/#EXTM3U/i.test(body) || /mpegurl/i.test(String(res.headers['content-type'] || '')));
    return { ok, status: res.status, len: body.length };
  } catch (e) {
    return { ok: false, status: 0, len: 0, err: e.message };
  }
}

async function play(params) {
  const p = typeof params === 'string' ? { playId: params } : (params || {});
  const raw = String(p.playId || p.play_id || p.id || p.url || '').trim();
  const flag = String(p.flag || '麻豆线路');
  const header = { 'User-Agent': UA, Referer: `${HOST}/`, Accept: '*/*' };
  log('info', `play 入口 playId=${raw.slice(0, 80)} flag=${flag}`);
  try {
    if (!raw) throw new Error('playId 为空');
    if (/^https?:\/\/[^\s]+\.(m3u8|mp4|flv|ts)(\?|#|$)/i.test(raw)) {
      log('info', 'play 命中媒体直链透传');
      return { urls: [{ name: '正片', url: raw }], flag, header, parse: 0, danmaku: '' };
    }
    // 支持：视频 id / /video/{id}/ / 完整详情 URL
    const idm = raw.match(/\/video\/(\d+)\//) || raw.match(/(\d{6,})/);
    if (!idm) throw new Error('无法解析视频 id');
    const vid = idm[1];
    const html = (await fetchHtml(`/video/${vid}/`)).data;
    const d = parseDetail(html, vid);
    if (!d.cfg || !d.cfg.rawPath) throw new Error('详情页未找到 __ARCHIVE_PLAYER__');
    const cands = buildCandidates(d.cfg, d.lines);
    if (!cands.length) throw new Error('无可用 m3u8 候选');
    const urls = [];
    for (const u of cands) {
      const r = await probeM3u8(u);
      log('info', `play 探测 ${u.slice(0, 110)} status=${r.status} len=${r.len} ok=${r.ok}`);
      if (r.ok) urls.push({ name: urls.length ? `备用线路${urls.length}` : '正片', url: u });
    }
    if (!urls.length) {
      // 探测都失败时兜底返回第一个候选，交给播放器再试
      log('warn', 'play 所有候选探测失败，兜底返回首个候选');
      urls.push({ name: '正片', url: cands[0] });
    }
    log('info', `play ${vid} 输出 ${urls.length} 条线路 → ${urls[0].url.slice(0, 120)}`);
    return { urls, flag, header, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw.slice(0, 60)} ${e.message}`);
    return { urls: [], flag, header, parse: 1, danmaku: '' };
  }
}
