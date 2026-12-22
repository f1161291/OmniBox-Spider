// @name 蜜色视频
// @author 宝宝巴士
// @description 蜜色(mis01.com) 采集源：React SPA + 明文 JSON API；首页轮播/最新/推荐，搜索按 keyword；详情 vodPlaySource 直取 m3u8（master→media 展开）；封面明文 JPEG
// @version 1.0.2
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/蜜色视频.js
// @dependencies axios
/**
 * ============ 蜜色（mis01.com）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   React SPA（发布页 title "粉湿专属"，应用名"蜜色"），后端明文 JSON API。
 *   API base = https://mis01.com/api（VITE_API_BASE_URL=/api）
 *   - /api/vod/carousel            轮播
 *   - /api/vod/latest?page&limit   最新（total 68540，3427 页）
 *   - /api/vod/recommend           推荐
 *   - /api/vod/search?keyword&page 搜索（keyword 必填且需 URL 编码）
 *   - /api/vod/detail/{vodId}      详情，vodPlaySource 分组对象含 m3u8
 *   - /api/configs                 配置
 *   字段：vodId / vodName / vodPic(相对路径) / vodClass[] / vodPreview(m3u8)
 *   详情 vodPlaySource = {"hsckm3u8":[{from,flag,url,playUrl,needParse:false}]}
 *   ★ 封面明文 JPEG（ffd8ffdb），不需要 AES 解密；
 *   ★ vodPreview / playUrl 是 master m3u8，需展开到 2000kb/hls/index.m3u8。
 *   站点无分类专用 API（getLatestVod 只传 page/limit），题材分类用搜索关键词实现。
 * v1.0.2（2026-12-23）标题清洗：/api/vod/search 返回的 vodName 带 <em> 高亮标签，
 *   toVod/detail 改用 plain() 去标签 + 解码 HTML 实体（&amp;/&lt;/&#x...; 等），避免卡片/详情标题显示 "<em>少妇</em>…"。
 * v1.0.1（2026-12-18）宿主兼容修正：
 *   - play 增加单值 url 字段（与 urls[0] 一致），宿主只读单值时也能用。
 *   - detail/play 入参兼容 videoId/video_id/vod_id/vodId/id/ids、playId/play_id/url/id。
 *   - module.exports/runner.run 移到文件末尾，避免 TDZ/宿主同步调用取不到。
 */
const axios = require('axios');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[mise]';
const UA = String(process.env.MISE_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const SITE = String(process.env.MISE_SITE || 'https://mis01.com').replace(/\/+$/, '');
const API = `${SITE}/api`;
const TIMEOUT = Math.max(5000, Number(process.env.MISE_TIMEOUT || 15000) || 15000);

// 首页分组（虚拟分组：最新/推荐/轮播；题材分类由搜索实现）
const CATEGORY_GROUPS = [
  { id: 'group:main', name: '精选', subs: [
    ['最新', '@latest'], ['推荐', '@recommend'], ['轮播', '@carousel'],
  ]},
  { id: 'group:theme', name: '题材', subs: [
    ['家庭乱伦', '家庭乱伦'], ['人妻熟女', '人妻熟女'], ['国产传媒', '国产传媒'],
    ['国产自拍', '国产自拍'], ['日本动漫', '日本动漫'], ['漫改系列', '漫改系列'],
  ]},
];
const TOP_CLASSES = CATEGORY_GROUPS.map((g) => ({ type_id: g.id, type_name: g.name }));
function buildClassFilters() {
  const filters = {};
  for (const g of CATEGORY_GROUPS) {
    filters[g.id] = [{
      key: 'sub', name: '子分类', init: '',
      value: g.subs.map(([name, val]) => ({ name, value: val })),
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

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
/** 去 HTML 标签（如搜索接口的 <em>高亮</em>）+ 解码常见 HTML 实体 */
function plain(v) {
  let s = text(v);
  if (!s) return '';
  if (/<[^>]*>|&#?[0-9a-zA-Z]+;/.test(s)) {
    s = s.replace(/<[^>]*>/g, '');
    s = s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g, (m, e) => {
      if (e === 'amp') return '&';
      if (e === 'lt') return '<';
      if (e === 'gt') return '>';
      if (e === 'quot') return '"';
      if (e === 'apos') return "'";
      if (e === 'nbsp') return ' ';
      try {
        if (e.charAt(1) === 'x' || e.charAt(1) === 'X') return String.fromCodePoint(parseInt(e.slice(2), 16));
        return String.fromCodePoint(parseInt(e.slice(1), 10));
      } catch (_) { return m; }
    });
    s = s.replace(/\s+/g, ' ').trim();
  }
  return s;
}
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }

async function apiGet(path, params) {
  const res = await axios.get(`${API}${path}`, {
    timeout: TIMEOUT, validateStatus: () => true,
    params: params || {},
    headers: { 'User-Agent': UA, 'Accept': 'application/json', 'Referer': `${SITE}/` },
  });
  if (res.status !== 200 || !res.data) throw new Error(`HTTP ${res.status}`);
  const j = typeof res.data === 'string' ? (() => { try { return JSON.parse(res.data); } catch (_) { return null; } })() : res.data;
  if (!j || j.code !== 200) throw new Error(`API ${j && j.code || '?'} ${j && j.msg || ''}`);
  return j.data;
}

function toVod(it) {
  if (!it) return null;
  const id = text(it.vodId);
  if (!id) return null;
  return {
    vod_id: id,
    vod_name: plain(it.vodName) || `视频 ${id}`,
    vod_pic: absUrl(text(it.vodPic), SITE),
    vod_remarks: (Array.isArray(it.vodClass) ? it.vodClass.join('/') : text(it.vodClass)) || '',
    _preview: text(it.vodPreview),
  };
}
function strip(v) { const { _preview, ...rest } = v; return rest; }

async function getLatest(page, limit) {
  const d = await apiGet('/vod/latest', { page, limit: limit || 20 });
  const items = (d && d.data) || [];
  return { list: items.map(toVod).filter(Boolean), total: d && d.total || 0, pages: d && d.totalPages || 0 };
}
async function getRecommend() {
  const d = await apiGet('/vod/recommend');
  const arr = Array.isArray(d) ? d : ((d && d.data) || []);
  return arr.map(toVod).filter(Boolean);
}
async function getCarousel() {
  const d = await apiGet('/vod/carousel');
  const arr = Array.isArray(d) ? d : ((d && d.data) || []);
  return arr.map(toVod).filter(Boolean);
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const [latest, recommend, carousel] = await Promise.all([
      getLatest(1, 20).catch(() => ({ list: [] })),
      getRecommend().catch(() => []),
      getCarousel().catch(() => []),
    ]);
    const seen = new Set();
    const list = [];
    for (const v of [...carousel, ...recommend, ...latest.list]) {
      if (seen.has(v.vod_id)) continue;
      seen.add(v.vod_id); list.push(strip(v));
    }
    log('info', `home class=${TOP_CLASSES.length} list=${list.length}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const cid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  let sub = pickSub(p);
  if (!sub && /^group:/i.test(cid)) {
    const g = CATEGORY_GROUPS.find((x) => x.id === cid);
    sub = (g && g.subs[0]) ? g.subs[0][1] : '';
  }
  try {
    if (!cid || cid === 'all' || !sub) {
      const r = await getLatest(page, 20);
      return { page, pagecount: r.pages || page, total: r.total, limit: 20, list: r.list.map(strip) };
    }
    // 虚拟分组
    if (sub === '@latest') {
      const r = await getLatest(page, 20);
      return { page, pagecount: r.pages || page, total: r.total, limit: 20, list: r.list.map(strip) };
    }
    if (sub === '@recommend' || sub === '@carousel') {
      const list = sub === '@recommend' ? await getRecommend() : await getCarousel();
      return { page: 1, pagecount: 1, total: list.length, limit: list.length, list: list.map(strip) };
    }
    // 题材分类：用搜索按分类名匹配
    const d = await apiGet('/vod/search', { keyword: sub, page });
    const items = (d && d.data) || [];
    const list = items.map(toVod).filter(Boolean);
    log('info', `category ${sub} page=${page} list=${list.length}`);
    return { page, pagecount: d.totalPages || page, total: d.total || list.length, limit: 20, list: list.map(strip) };
  } catch (e) {
    log('error', `category ${cid}/${sub} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 20, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const d = await apiGet('/vod/search', { keyword: kw, page });
    const items = (d && d.data) || [];
    const list = items.map(toVod).filter(Boolean);
    log('info', `search "${kw}" page=${page} list=${list.length}`);
    return { page, pagecount: d.totalPages || page, total: d.total || list.length, limit: 20, list: list.map(strip) };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 20, list: [] };
  }
}

async function findVod(id) {
  const d = await apiGet(`/vod/detail/${encodeURIComponent(id)}`);
  return d || null;
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.video_id || p.vod_id || p.vodId || p.id || p.ids || '').trim();
  if (!raw) return { list: [] };
  try {
    const d = await findVod(raw);
    if (!d) return { list: [] };
    // vodPlaySource 分组对象：{ lineName: [{from,flag,url,playUrl,needParse}] }
    const sources = [];
    const ps = d.vodPlaySource || {};
    if (typeof ps === 'object' && !Array.isArray(ps)) {
      for (const [lineName, eps] of Object.entries(ps)) {
        if (!Array.isArray(eps)) continue;
        const episodes = eps.map((e, i) => ({
          name: text(e.flag) || `第${i + 1}集`,
          playId: text(e.playUrl || e.url),
        })).filter((x) => x.playId);
        if (episodes.length) sources.push({ name: lineName, episodes });
      }
    }
    const out = {
      vod_id: raw,
      vod_name: plain(d.vodName) || `视频 ${raw}`,
      vod_pic: absUrl(text(d.vodPic), SITE),
      vod_content: (Array.isArray(d.vodClass) ? d.vodClass.join('/') : ''),
      vod_remarks: text(d.rating),
      vod_play_from: sources.map((s) => s.name).join('$$$'),
      vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('#'),
      vod_play_sources: sources,
    };
    log('info', `detail ${raw} name=${out.vod_name.slice(0, 30)} lines=${sources.length}`);
    return { list: [out] };
  } catch (e) {
    log('error', `detail ${raw} ${e.message}`);
    return { list: [] };
  }
}

/** master m3u8 → media m3u8（最高带宽变体） */
async function resolveMediaUrl(url) {
  const u = String(url || '').trim();
  if (!/\.m3u8(\?|#|$)/i.test(u)) return u;
  try {
    const res = await axios.get(u, { timeout: TIMEOUT, validateStatus: () => true, headers: { 'User-Agent': UA } });
    if (res.status !== 200 || !res.data) return u;
    const body = typeof res.data === 'string' ? res.data : '';
    if (!/#EXT-X-STREAM-INF/i.test(body)) return u;
    const lines = body.split(/\r?\n/);
    let best = null;
    for (let i = 0; i < lines.length; i++) {
      if (!/^#EXT-X-STREAM-INF/i.test(lines[i].trim())) continue;
      const bw = Number((lines[i].match(/BANDWIDTH=(\d+)/i) || [])[1] || 0);
      let j = i + 1;
      while (j < lines.length && (!lines[j].trim() || lines[j].trim().charAt(0) === '#')) j++;
      const uri = (lines[j] || '').trim();
      if (uri && (!best || bw >= best.bw)) best = { uri, bw };
    }
    if (!best) return u;
    const abs = absUrl(best.uri, u);
    log('info', `play master→media ${String(abs).slice(0, 100)}`);
    return abs || u;
  } catch (_) { return u; }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.play_id || p.url || p.id || p.vodId || p.ids || '').trim();
  if (!raw) return { url: '', urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    let url = '';
    if (/^https?:\/\//i.test(raw) && /\.m3u8/i.test(raw)) {
      url = raw;
    } else {
      // 传的是 vodId → 详情取第一条线路
      const d = await findVod(raw);
      const ps = (d && d.vodPlaySource) || {};
      for (const eps of Object.values(ps)) {
        if (Array.isArray(eps) && eps[0] && (eps[0].playUrl || eps[0].url)) {
          url = text(eps[0].playUrl || eps[0].url); break;
        }
      }
    }
    if (!url) throw new Error('未取到播放地址');
    const finalUrl = await resolveMediaUrl(url);
    log('info', `play url=${finalUrl.slice(0, 110)}`);
    return { url: finalUrl, urls: [{ name: '正片', url: finalUrl }], flag: 'default', header: {}, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], url: '', flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}

module.exports = { home, category, detail, search, play };
if (typeof runner !== 'undefined' && runner && typeof runner.run === 'function') runner.run(module.exports);
