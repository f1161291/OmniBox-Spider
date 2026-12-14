// @name 尤物视频
// @author 宝宝巴士
// @description 尤物视频(u5ls.com) 采集源：SPA 站点，全站内容在 loading(JSON) 里，片名/分类名为 base32(parseInt(x,32)) 混淆需还原；播放地址走 /play/{id}.html 的反转+base64+decodeURIComponent 解出 m3u8 直链（封面同目录 index.m3u8 亦可，master→media 自动展开）；16 分类 + 时间/日/周/月/总榜排序 + 关键词搜索分页；内置域名池轮换
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/尤物视频.js
// @dependencies axios,cheerio
/**
 * ============ 尤物视频（u5ls.com）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   SPA（title "loading.."），首页 HTML 直接内嵌 loading({...}) JSON：
 *     { site, type:{list:[{id,name}×16]}, word:[...], data:[{id,name,list:[{id,name,src}]}] }
 *   - 封面 src = https://<图床>/<日期>/<路径>/1.jpg（明文，实测 200 image/jpeg）
 *   - 视频 = 同目录 index.m3u8（master）→ 2000kb/hls/index.m3u8（media，含 AES-128 key.key）
 *     ★ 即：把封面 src 的 1.jpg 换成 index.m3u8 就是播放地址
 *   - 标题/分类名是 base32 混淆串（如 "17MH-PCP-R64-..."），必须还原：
 *       String(s).replace(/([A-z\d]+)-?/g, (m,t) => String.fromCodePoint(parseInt(t,32)))
 *     即每个字符被编码成 base32 数字、用 "-" 分隔。不还原就是「标题异常」（满屏乱码串）。
 *     判定：整串只由 [A-z\d-] 组成且含 "-" 才当混淆串解码，避免把 "index" 这类普通 ASCII 误解。
 *   - 图床域名会轮换（uqetyzxa.com 等），脚本自动从 src 提取，不写死
 *
 * 【定位】列表浏览 + 直链播放：home/category/search/detail/play 全部可用。
 */
const axios = require('axios');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[u5]';
const UA = String(process.env.U5_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const HOSTS = String(process.env.U5_HOSTS || 'https://u5ls.com').split(',')
  .map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);

// 封面图床：站点列表里的 src 就是真图床（会轮换），实测 uqetyzxa.com 有效；
// 而播放域名 api-pstatp.com 只出 m3u8，其上的 1.jpg 是 403 —— 两者不能混用。
const COVER_HOSTS = String(process.env.U5_COVER_HOSTS || 'https://uqetyzxa.com').split(',')
  .map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);
// id -> 列表里见过的封面 src（home/category/search 抓到即登记，detail 直接复用）
const _srcCache = new Map();
const TIMEOUT = Math.max(5000, Number(process.env.U5_TIMEOUT || 15000) || 15000);

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }

/* ---------------- base32 混淆还原（与官方 loading.min.js 完全一致） ---------------- */
const B32_RE = /([A-z\d]+)-?/g;
// 站点把每个字符编码成 base32 数字、用 "-" 分隔："N14-SJ9-12E6-164H" -> "尤物视频"
function b32Decode(text) {
  if (text === null || text === undefined) return '';
  const src = String(text);
  // 只对「疑似混淆串」解码：整串仅由 [A-z0-9-] 组成且含 "-"。
  // 否则普通词（index / 纯中文）会被 parseInt 拆成乱码 —— 这是上一版「标题异常」的根源。
  if (!/^[A-z\d]+(-[A-z\d]+)+$/.test(src)) return src;
  return src.replace(B32_RE, (m, t) => {
    const n = parseInt(t, 32);
    if (!Number.isNaN(n) && n >= 0 && n <= 0x10ffff) {
      try { return String.fromCodePoint(n); } catch (_) { return m; }
    }
    return m;
  });
}

/* ---------------- 播放串解码：反转 + base64 + decodeURIComponent ---------------- */
function decodePlayUrl(raw) {
  if (!raw) return '';
  try {
    const reversed = String(raw).split('').reverse().join('');
    const bytes = Buffer.from(reversed, 'base64').toString('binary');
    return decodeURIComponent(bytes);
  } catch (_) { return ''; }
}

/** 抓站内任意页面 HTML（含内嵌 loading 数据），带域名轮换 */
async function fetchShell(pathname) {
  const path = pathname === undefined ? '/' : String(pathname || '/');
  let lastErr = null;
  for (const host of HOSTS) {
    try {
      const res = await axios.get(`${host}${path}`, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: {
          'User-Agent': UA, Referer: `${host}/`, 'Accept': 'text/html,*/*',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
      });
      if (res.status === 200 && res.data) return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      throw new Error(`HTTP ${res.status}`);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('请求失败');
}

/** 解析 loading({...}) 内嵌 JSON（括号配平，避免直接 JSON.parse 失败） */
function parseShellData(html) {
  const s = String(html || '');
  const i = s.indexOf('loading({');
  if (i < 0) return null;
  const start = s.indexOf('{', i);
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
  try { return JSON.parse(s.slice(start, end)); } catch (_) { return null; }
}

// 页面数据缓存（按路径），避免同一请求重复抓；TTL 5 分钟
const _pageCache = new Map();
async function getData(pathname, force) {
  const key = String(pathname || '/');
  const hit = _pageCache.get(key);
  if (hit && !force && Date.now() - hit.t < 5 * 60 * 1000) return hit.data;
  const html = await fetchShell(key);
  const data = parseShellData(html);
  if (!data) throw new Error(`页面未解析到 loading 数据 @ ${key}`);
  _pageCache.set(key, { t: Date.now(), data });
  return data;
}

/** 从内嵌数据取分类列表 [{id,name}]（name 已还原） */
function readTypes(data) {
  const arr = data && data.type && Array.isArray(data.type.list) ? data.type.list : [];
  return arr.map((t) => ({ id: String(t.id), name: b32Decode(t.name) || `分类${t.id}` }));
}

/** 封面 src → 视频 m3u8（把末尾 1.jpg 换成 index.m3u8） */
function coverToM3u8(src) {
  const u = String(src || '').trim();
  if (!u) return '';
  return u.replace(/\/[^/]+\.(jpg|jpeg|png|webp)(\?.*)?$/i, '/index.m3u8');
}

function toVod(item) {
  if (!item) return null;
  const id = String(item.id || '').trim();
  const src = text(item.src);
  if (id && src) _srcCache.set(id, src);
  // 标题必须 base32 还原，否则宿主列表里就是 "17MH-PCP-R64-..." 这类异常串
  return {
    vod_id: id,
    vod_name: b32Decode(text(item.name)) || `视频 ${id}`,
    vod_pic: src,
    vod_remarks: '',
    _m3u8: coverToM3u8(src),
  };
}
function strip(vod) { const { _m3u8, ...rest } = vod; return rest; }

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const data = await getData('/');
    const all = [];
    const groups = Array.isArray(data.data) ? data.data : [];
    for (const g of groups) {
      for (const it of (Array.isArray(g.list) ? g.list : [])) {
        const v = toVod(it);
        if (v && !all.find((x) => x.vod_id === v.vod_id)) all.push(v);
      }
    }
    const types = readTypes(data);
    const classes = [{ type_id: 'all', type_name: '全部' }];
    for (const t of types) classes.push({ type_id: t.id, type_name: t.name });
    log('info', `home class=${classes.length} list=${all.length}`);
    // filters 挂在 home 上，宿主切换分类时才带得出排序选项
    return { class: classes, filters: buildFilters(types), list: all.slice(0, 200).map(strip) };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: [], filters: {}, list: [] };
  }
}

/* ---------------- 排序与筛选 ---------------- */
// 官方 loading.min.js：[["time","最近更新"],["day","今日热播"],["week","本周热播"],["month","本月热播"],["hits","总播放量"]]
// time 无路径段（/type/1.html），其余为 /type/day/1.html
const SORTS = [['time', '最近更新'], ['day', '今日热播'], ['week', '本周热播'], ['month', '本月热播'], ['hits', '总播放量']];
const PAGE_LIMIT = 16; // 站点每页固定 16 条（末页可能更少）
function sortPath(sort) { return sort && sort !== 'time' && SORTS.some((x) => x[0] === sort) ? `${sort}/` : ''; }
function pickSort(p) {
  const f = (p && p.filters) || (p && p.filter) || {};
  const raw = String((p && (p.sort || p.order)) || f.sort || f.order || '').trim();
  return SORTS.some((x) => x[0] === raw) ? raw : 'time';
}
function pickPage(p) {
  const n = Number((p && (p.page || p.pageNum || p.pg)) || 1);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}
function buildFilters(types) {
  const one = SORTS.map(([value, name]) => ({ name, value }));
  const out = {};
  for (const t of types) out[t.id] = [{ key: 'sort', name: '排序', init: 'time', value: one }];
  return out;
}
function emptyPage(page) { return { page: page || 1, pagecount: 0, total: 0, limit: 0, list: [] }; }

/** 把某个列表页（type/search）的 data 转成宿主分页结构 */
function pageResult(data, page) {
  const list = (data && Array.isArray(data.list) ? data.list : []).map(toVod).filter(Boolean);
  const pg = (data && data.paging) || {};
  const pagecount = Number(pg.count) || 1;          // 站点 paging.count 是总页数
  const cur = Number(pg.page) || page || 1;
  const total = list.length ? pagecount * PAGE_LIMIT : 0; // 官方无总条数，按 页数×每页 估
  return { page: cur, pagecount, total, limit: PAGE_LIMIT, list: list.map(strip) };
}

async function category(params) {
  const p = params || {};
  const cid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const page = pickPage(p);
  const sort = pickSort(p);
  try {
    // 站点头页只有 3 个分组（1/2/4）的预览，没有「全部」聚合页；all 就用首页三组拼一页
    if (!cid || cid === 'all') {
      const data = await getData('/');
      const all = [];
      for (const g of (Array.isArray(data.data) ? data.data : [])) {
        for (const it of (Array.isArray(g.list) ? g.list : [])) {
          const v = toVod(it);
          if (v && !all.find((x) => x.vod_id === v.vod_id)) all.push(v);
        }
      }
      const types = readTypes(data);
      log('info', `category all list=${all.length}`);
      return {
        page: 1, pagecount: 1, total: all.length, limit: all.length,
        filters: buildFilters(types), list: all.slice(0, 200).map(strip),
      };
    }
    const path = `/type/${sortPath(sort)}${encodeURIComponent(cid)}${page > 1 ? `-${page}` : ''}.html`;
    const data = await getData(path);
    const types = readTypes(data);
    const res = pageResult(data.data, page);
    log('info', `category ${cid} sort=${sort} page=${res.page}/${res.pagecount} list=${res.list.length}`);
    return { ...res, filters: buildFilters(types) };
  } catch (e) {
    log('error', `category ${cid} ${e.message}`);
    return emptyPage(page);
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  if (!kw) return emptyPage(1);
  const page = pickPage(p);
  const sort = pickSort(p);
  try {
    const path = `/search/${sortPath(sort)}${encodeURIComponent(kw)}${page > 1 ? `-${page}` : ''}.html`;
    const data = await getData(path);
    const res = pageResult(data.data, page);
    log('info', `search "${kw}" sort=${sort} page=${res.page}/${res.pagecount} list=${res.list.length}`);
    return res;
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return emptyPage(page);
  }
}

/**
 * 由播放直链推封面：.../{日期}/{hash}/index.m3u8 -> https://<封面图床>/{日期}/{hash}/1.jpg
 * 注意必须换到 COVER_HOSTS（播放域名 api-pstatp.com 上的 1.jpg 恒 403）
 */
function coverFromPlayUrl(url) {
  if (!url) return '';
  const m = String(url).match(/\/(\d{8})\/([A-Za-z0-9]{4,})\/index\.m3u8(?:\?.*)?$/i);
  if (!m) return '';
  const path = `/${m[1]}/${m[2]}/1.jpg`;
  return COVER_HOSTS.length ? `${COVER_HOSTS[0]}${path}` : String(url).replace(/\/index\.m3u8(?:\?.*)?$/i, '/1.jpg');
}

/** 详情/播放页数据：{ id, name(已解码), playUrl, pic } */
async function fetchPlayInfo(id) {
  const data = await getData(`/play/${encodeURIComponent(id)}.html`);
  const play = (data && data.data && data.data.play) || {};
  const url = decodePlayUrl(play.url || '');
  const pid = String(play.id || id);
  // 封面优先级：列表里见过的原始 src > 由播放直链推断的封面图床路径
  const pic = _srcCache.get(pid) || _srcCache.get(String(id)) || coverFromPlayUrl(url);
  return {
    id: pid,
    name: b32Decode(text(play.name)) || text(data && data.data && data.data.name) || `视频 ${pid}`,
    playUrl: url,
    pic,
  };
}

// 按 id 找视频（含 _m3u8）：优先请求 /play/{id}.html（标题准确），失败再扫首页
async function findVod(id) {
  try {
    const info = await fetchPlayInfo(id);
    if (info.playUrl || info.name) {
      return {
        vod_id: info.id, vod_name: info.name, vod_pic: info.pic,
        vod_remarks: '', _m3u8: info.playUrl || coverToM3u8(info.pic),
      };
    }
  } catch (_) {}
  const data = await getData('/');
  for (const g of (Array.isArray(data.data) ? data.data : [])) {
    for (const it of (Array.isArray(g.list) ? g.list : [])) {
      if (String(it.id) === String(id)) return toVod(it);
    }
  }
  return null;
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const v = await findVod(raw);
    if (!v) return { list: [] };
    const out = strip(v);
    out.vod_play_from = '默认';
    out.vod_play_url = `正片$${raw}`;
    out.vod_play_sources = [{ name: '默认', episodes: [{ name: '正片', playId: raw }] }];
    log('info', `detail ${raw} name=${v.vod_name.slice(0, 40)}`);
    return { list: [out] };
  } catch (e) {
    log('error', `detail ${raw} ${e.message}`);
    return { list: [] };
  }
}

/** master → media 清单展开（取带宽最高的变体，解析相对路径） */
async function resolveMediaUrl(url) {
  const u = String(url || '').trim();
  if (!/\.m3u8(\?|#|$)/i.test(u)) return u;
  try {
    const res = await axios.get(u, { timeout: TIMEOUT, validateStatus: () => true, headers: { 'User-Agent': UA, Referer: `${HOSTS[0]}/` } });
    if (res.status !== 200 || !res.data) return u;
    const body = typeof res.data === 'string' ? res.data : '';
    if (!/#EXT-X-STREAM-INF/i.test(body)) return u; // 已是 media 清单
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
    log('info', `play master→media ${abs.slice(0, 100)}`);
    return abs || u;
  } catch (_) { return u; }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    let m3u8 = '';
    if (/^https?:\/\//i.test(raw) && /\.m3u8/i.test(raw)) {
      m3u8 = raw;
    } else {
      m3u8 = await fetchPlayInfo(raw).then((x) => x.playUrl).catch(() => '');
      if (!m3u8) { const v = await findVod(raw); if (v) m3u8 = v._m3u8; }
    }
    if (!m3u8) throw new Error('未找到播放地址');
    const finalUrl = await resolveMediaUrl(m3u8);
    log('info', `play ${raw} url=${finalUrl.slice(0, 110)}`);
    return {
      urls: [{ name: '正片', url: finalUrl }], flag: 'default',
      header: { 'User-Agent': UA, Referer: `${HOSTS[0]}/` }, parse: 0, danmaku: '',
    };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
