// @name porn吃瓜网
// @version 1.0.0
// @author omnibox-spider
// @description porncgw.com 采集源：首页/20+ 分类列表、搜索、详情（含多集短剧选集）、播放（POST playback 接口取 m3u8 直链，parse=0）。站点带 Cloudflare，需带浏览器 UA；API 为明文 JSON，无需登录态。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/porn吃瓜网.js
//
// 环境变量（全部可选）：
//   PCGW_HOST      站点根，默认 https://porncgw.com
//   PCGW_UA        User-Agent
//   PCGW_TIMEOUT   单请求超时毫秒，默认 20000
//   PCGW_DEBUG     1 打印详细日志
//
// 站点协议（2026-12-24 真网实测）：
//   - 列表：GET /api/videos/category/{slug}?page=N&size=20；另有 /api/feed/recommend、/api/feed/today、/api/videos/long
//   - 搜索：GET /api/search?q={kw}&type=video&page=N
//   - 详情：GET /api/videos/{id}；多集剧 GET /api/videos/{id}/episodes
//   - 播放：POST /api/videos/{id}/playback 或 /api/videos/{id}/episodes/{ep}/playback，body={}
//     响应 data.streams.main / preview 为 m3u8 直链（AES-128 HLS，签名 auth_key 已内置），parse=0
//   - 响应格式：{status:1, data:{...}, msg:"", req_time:...}
//   - 图片：https://pic.bnghgs.cn/...?auth_key=...（带时效签名，直接展示）
//
// stdout 纪律：宿主通过 stdout 读 handler 返回的 JSON，本脚本绝不向 stdout 写日志。

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) { OmniBox = { log() {} }; }
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

const http = require('http');
const https = require('https');
const zlib = require('zlib');

const SCRIPT_VERSION = '1.0.0';
const PREFIX = '[porncgw]';
const DEBUG = String(process.env.PCGW_DEBUG || '') === '1';

function normalizeHost(v) {
  let s = String(v || '').trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { return new URL(s).origin; } catch (_) { return ''; }
}

const HOST = normalizeHost(process.env.PCGW_HOST || process.env.SITE_API || 'https://porncgw.com') || 'https://porncgw.com';
const UA = String(process.env.PCGW_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(3000, parseInt(process.env.PCGW_TIMEOUT || '20000', 10) || 20000);

const CATEGORIES = [
  { type_id: 'home', type_name: '首页最新' },
  { type_id: 'recommend', type_name: '推荐吃瓜' },
  { type_id: 'today', type_name: '今日吃瓜' },
  { type_id: 'hot', type_name: '热门爆料' },
  { type_id: 'xsxy', type_name: '学生校园' },
  { type_id: 'whhl', type_name: '网红黑料' },
  { type_id: 'snsf', type_name: '熟女少妇' },
  { type_id: 'cgbd', type_name: '吃瓜榜单' },
  { type_id: 'shrd', type_name: '社会热点' },
  { type_id: 'ylbg', type_name: '娱乐八卦' },
  { type_id: 'wybl', type_name: '网友爆料' },
  { type_id: 'entertainment', type_name: '热门短片' },
  { type_id: 'cgtq', type_name: '出轨偷情' },
  { type_id: 'zplc', type_name: '自拍流出' },
  { type_id: 'door', type_name: '门事件' },
  { type_id: 'jiudian', type_name: '酒店' },
  { type_id: 'chezhen', type_name: '车震' },
  { type_id: 'ai', type_name: 'AI成人' },
  { type_id: 'aidj', type_name: 'AI短剧' },
  { type_id: 'AImj', type_name: 'AI漫剧' },
  { type_id: 'long', type_name: '长视频' },
];
const CATEGORY_IDS = new Set(CATEGORIES.map(c => c.type_id.toLowerCase()));

/* ---------------- 日志：stdout 严禁输出，宿主面板只收 OmniBox.log ---------------- */
function logL(level, msg) {
  const line = `${PREFIX} ${msg}`;
  try { process.stderr.write(line + '\n'); } catch (_) {}
  try {
    if (OmniBox && typeof OmniBox.log === 'function') {
      Promise.resolve(OmniBox.log(level, line)).catch(() => {});
    }
  } catch (_) {}
}
function logI(msg) { logL('info', msg); }
function logW(msg) { logL('warn', msg); }
function logE(msg) { logL('error', msg); }
function logD(msg) { if (DEBUG) logL('info', msg); }

/* ---------------- HTTP ---------------- */
function readBodyOf(res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => {
      let buf = Buffer.concat(chunks);
      const enc = String((res.headers && res.headers['content-encoding']) || '').toLowerCase();
      try {
        if (enc === 'gzip') buf = zlib.gunzipSync(buf);
        else if (enc === 'deflate') buf = zlib.inflateSync(buf);
        else if (enc === 'br') buf = zlib.brotliDecompressSync(buf);
      } catch (_) {}
      resolve(buf.toString('utf8'));
    });
    res.on('error', reject);
  });
}

function requestRaw(url, options) {
  options = options || {};
  const method = String(options.method || 'GET').toUpperCase();
  const data = options.data;
  const body = data == null ? '' : (typeof data === 'string' ? data : JSON.stringify(data));
  const headers = Object.assign({
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'Referer': HOST + '/',
    'Origin': HOST,
    'X-Requested-With': 'XMLHttpRequest',
    'Connection': 'close',
  }, options.headers || {});
  if (body && !headers['Content-Type']) headers['Content-Type'] = 'application/json; charset=utf-8';
  if (body) headers['Content-Length'] = Buffer.byteLength(body);

  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method,
      headers,
      timeout: TIMEOUT,
    }, async res => {
      try {
        const text = await readBodyOf(res);
        resolve({ statusCode: Number(res.statusCode) || 0, headers: res.headers || {}, body: text });
      } catch (e) { reject(e); }
    });
    req.on('timeout', () => { try { req.destroy(new Error('请求超时')); } catch (_) {} });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function api(path, params, method) {
  const m = String(method || 'GET').toUpperCase();
  const clean = {};
  Object.keys(params || {}).forEach(k => {
    const v = params[k];
    if (v !== undefined && v !== null && v !== '') clean[k] = v;
  });
  let url = HOST + path;
  let payload = null;
  if (m === 'GET') {
    const qs = Object.keys(clean).map(k => `${encodeURIComponent(k)}=${encodeURIComponent(clean[k])}`).join('&');
    if (qs) url += (url.includes('?') ? '&' : '?') + qs;
  } else {
    payload = clean;
  }
  logD(`[api] ${m} ${url}${payload ? ' body=' + JSON.stringify(payload) : ''}`);
  return requestRaw(url, { method: m, data: payload }).then(res => {
    let json;
    try { json = JSON.parse(res.body); }
    catch (_) { throw new Error(`非 JSON 响应 HTTP ${res.statusCode}: ${(res.body || '').slice(0, 160)}`); }
    if (res.statusCode !== 200) throw new Error(`HTTP ${res.statusCode}`);
    if (json.status !== 1 && json.code !== 200) throw new Error(json.msg || `API 异常 status=${json.status}`);
    return json.data || {};
  });
}

/* ---------------- 数据映射 ---------------- */
function cleanText(v) {
  return String(v == null ? '' : v).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}
function absUrl(u, base) {
  const s = cleanText(u);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return 'https:' + s;
  try { return new URL(s, base || HOST).href; } catch (_) { return s; }
}
function formatDuration(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '';
  const sec = Math.round(n);
  const mm = Math.floor(sec / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
function toPage(p) {
  const n = parseInt(p && (p.page || p.pagecount || p.pageNo || p.pn), 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}
function toSize(p) {
  const n = parseInt(p && (p.size || p.limit || p.pageSize), 10);
  return Number.isFinite(n) && n >= 1 && n <= 60 ? n : 20;
}
function pickId(p) {
  return cleanText(p && (p.videoId || p.video_id || p.vod_id || p.vodId || p.id || p.ids));
}

function mapItem(it) {
  if (!it || typeof it !== 'object') return null;
  const id = cleanText(it.id);
  const title = cleanText(it.title);
  if (!id || !title) return null;
  const dur = formatDuration(it.duration);
  const remarks = cleanText(it.episode_badge) || dur || cleanText(it.ep_time_ago) || '高清';
  return {
    vod_id: id,
    vod_name: title,
    vod_pic: absUrl(it.cover),
    vod_remarks: remarks,
    vod_tag: 'video',
    vod_content: cleanText(it.desc || it.description),
    vod_author: cleanText(it.author && it.author.name),
    vod_play_from: 'porn吃瓜',
    vod_play_url: `正片$${id}|0`,
  };
}
function mapList(items) {
  const out = [];
  const seen = new Set();
  (Array.isArray(items) ? items : []).forEach(it => {
    const v = mapItem(it);
    if (v && !seen.has(v.vod_id)) { seen.add(v.vod_id); out.push(v); }
  });
  return out;
}
function pageResult(list, page, pagination) {
  const pg = pagination || {};
  const total = Math.max(0, Number(pg.total) || list.length);
  const pages = Math.max(1, Number(pg.pages) || (total ? Math.ceil(total / (Number(pg.size) || 20)) : 1));
  return {
    page: Number(pg.page) || page,
    pagecount: pages,
    total,
    limit: Number(pg.size) || list.length,
    list,
  };
}
function emptyPage(page) {
  return { page: page || 1, pagecount: 1, total: 0, limit: 0, list: [] };
}
function sourceOf(catId) {
  const id = String(catId || 'home').trim();
  if (id === 'home' || id === '/' || id === 'latest' || id === '首页') return 'videos/category/home';
  if (id === 'recommend') return 'feed/recommend';
  if (id === 'today') return 'feed/today';
  if (id === 'long' || id === 'long-video') return 'videos/long';
  if (/^[a-z0-9_-]+$/i.test(id)) return `videos/category/${id}`;
  return 'videos/category/home';
}

function parsePlayId(raw) {
  const s = cleanText(raw).replace(/^@/, '');
  const parts = s.split(/[|@_]/);
  const id = cleanText(parts[0]).replace(/^\/video\/|\/$/g, '').replace(/^drama\//, '').split('/')[0];
  const ep = parseInt(parts[1], 10);
  return { id, ep: Number.isFinite(ep) && ep > 0 ? ep : 0 };
}

/* ---------------- 五个 handler ---------------- */
async function home(params, context) {
  try {
    await logI(`[home] 开始 v=${SCRIPT_VERSION} host=${HOST}`);
    let res = null;
    let list = [];
    for (const source of ['videos/category/home', 'feed/today']) {
      try {
        const data = await api(`/api/${source}`, { page: 1, size: 20 });
        list = mapList(data.items);
        if (list.length) { res = data; break; }
      } catch (e) {
        await logW(`[home] ${source} 失败: ${(e && e.message) || e}`);
      }
    }
    await logI(`[home] 返回 list=${list.length} total=${((res && res.pagination) || {}).total || 0}`);
    return { class: CATEGORIES, filters: [], list };
  } catch (e) {
    await logE(`[home] 失败: ${(e && e.message) || e}`);
    return { class: CATEGORIES, filters: [], list: [] };
  }
}

async function category(params, context) {
  const page = toPage(params);
  const size = toSize(params);
  const catId = cleanText(params && (params.categoryId || params.type_id || params.typeId || params.tid || params.id)) || 'home';
  const source = sourceOf(catId);
  try {
    await logI(`[category] id=${catId} page=${page} source=${source}`);
    const data = await api(`/api/${source}`, { page, size });
    const list = mapList(data.items);
    await logI(`[category] 返回 list=${list.length} total=${((data.pagination) || {}).total || 0}`);
    return pageResult(list, page, data.pagination);
  } catch (e) {
    await logE(`[category] 失败: ${(e && e.message) || e}`);
    return emptyPage(page);
  }
}

async function search(params, context) {
  const page = toPage(params);
  const kw = cleanText(params && (params.keyword || params.wd || params.q || params.word || params.search));
  if (!kw) {
    await logI('[search] 关键词为空');
    return emptyPage(page);
  }
  try {
    await logI(`[search] kw=${kw} page=${page}`);
    const data = await api('/api/search', { q: kw, type: 'video', page });
    const list = mapList(data.items);
    await logI(`[search] 返回 list=${list.length} total=${((data.pagination) || {}).total || 0}`);
    return pageResult(list, page, data.pagination);
  } catch (e) {
    await logE(`[search] 失败: ${(e && e.message) || e}`);
    return emptyPage(page);
  }
}

async function detail(params, context) {
  const raw = pickId(params);
  const parsed = parsePlayId(raw);
  const id = parsed.id;
  if (!/^\d+$/.test(id)) {
    await logW(`[detail] 无效 videoId: ${raw}`);
    return { list: [] };
  }
  try {
    await logI(`[detail] id=${id}`);
    const d = await api(`/api/videos/${id}`);
    const title = cleanText(d.title) || cleanText(params && params.vod_name);
    const cover = absUrl(d.cover);
    const desc = cleanText(d.description);
    const author = cleanText(d.author && d.author.name);
    const remarks = cleanText(d.episode_badge) || formatDuration(d.duration) || '高清';
    const tagNames = Array.isArray(d.tags) ? d.tags.filter(Boolean).join(',') : '';

    const episodes = [];
    const epCount = Math.max(0, Number(d.episode_count) || 0);
    if (epCount > 1) {
      try {
        const epData = await api(`/api/videos/${id}/episodes`);
        const items = (epData && epData.items) || [];
        items.forEach((it, idx) => {
          if (it && it.playable === false) return;
          const ep = Number(it.ep) || idx + 1;
          episodes.push({ name: cleanText(it.title) || `${title} EP${ep}`, playId: `${id}|${ep}` });
        });
        await logI(`[detail] 选集接口返回 ${episodes.length} 集`);
      } catch (e) {
        await logW(`[detail] 选集接口失败，回退顺序生成: ${(e && e.message) || e}`);
      }
      if (!episodes.length) {
        for (let ep = 1; ep <= Math.min(epCount, 100); ep++) {
          episodes.push({ name: `${title} EP${ep}`, playId: `${id}|${ep}` });
        }
      }
    } else {
      episodes.push({ name: title || '正片', playId: `${id}|0` });
    }

    const sources = [{ name: 'porn吃瓜', episodes }];
    const item = {
      vod_id: id,
      vod_name: title,
      vod_pic: cover,
      vod_content: desc,
      vod_remarks: remarks,
      vod_tag: 'video',
      vod_author: author,
      vod_play_from: 'porn吃瓜',
      vod_play_url: episodes.map(e => `${e.name}$${e.playId}`).join('#'),
      vod_play_sources: sources,
    };
    if (tagNames) item.vod_tag_names = tagNames;
    await logI(`[detail] 返回 title=${title} covers=${cover ? 1 : 0} episodes=${episodes.length}`);
    return { list: [item] };
  } catch (e) {
    await logE(`[detail] 失败: ${(e && e.message) || e}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const raw = cleanText(params && (params.playId || params.play_url || params.url || params.id || params.vod_id || params.videoId));
  const flag = cleanText(params && (params.flag || params.playFrom || params.from)) || 'porn吃瓜';
  const header = { 'User-Agent': UA, 'Referer': HOST + '/' };
  if (/^https?:\/\//i.test(raw)) {
    return { url: raw, urls: [{ name: '正片', url: raw }], flag, header, parse: 0 };
  }
  const parsed = parsePlayId(raw);
  const id = parsed.id;
  if (!/^\d+$/.test(id)) {
    await logW(`[play] 无效 playId: ${raw}`);
    return { urls: [], flag, header, parse: 0 };
  }
  try {
    const path = parsed.ep > 0
      ? `/api/videos/${id}/episodes/${parsed.ep}/playback`
      : `/api/videos/${id}/playback`;
    await logI(`[play] id=${id} ep=${parsed.ep}`);
    const d = await api(path, {}, 'POST');
    const streams = (d && d.streams) || {};
    const url = cleanText(streams.main) || cleanText(streams.hevc) || cleanText(streams.preview);
    if (!url) {
      await logW(`[play] id=${id} 无可用流`);
      return { urls: [], flag, header, parse: 0 };
    }
    const cdn = d.cdn || {};
    if (cdn.authKey && cdn.authValue) header[cdn.authKey] = cdn.authValue;
    if (cdn.app) header['x-cdn-app'] = cdn.app;
    await logI(`[play] 返回 m3u8=${url.slice(0, 120)}...`);
    return { url, urls: [{ name: '正片', url }], flag, header, parse: 0 };
  } catch (e) {
    await logE(`[play] 失败: ${(e && e.message) || e}`);
    return { urls: [], flag, header, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
