// @name porn吃瓜网
// @version 1.0.4
// @author omnibox-spider
// @description porncgw.com 采集源：首页/20+ 分类列表、搜索、详情（含多集短剧选集）、播放（POST playback 取 m3u8）。站点带 Cloudflare，需带浏览器 UA；API 为明文 JSON，无需登录态。v1.0.4：CDN(y(d)-*-hls.bustvg.cn) 的 m3u8/key/ts 要求 Referer=https://porncgw.com/，OmniBox 网页端带自身 Origin/Referer 会 567/403，新增内置本地流代理带正确 Referer 转发并改写清单，彻底解决视频加载不出来
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/porn吃瓜网.js
//
// 环境变量（全部可选）：
//   PCGW_HOST      站点根，默认 https://porncgw.com
//   PCGW_UA        User-Agent
//   PCGW_TIMEOUT   单请求超时毫秒，默认 20000
//   PCGW_DEBUG     1 打印详细日志
//   PCGW_PROXY_PORT  本地流代理端口，默认 10028（避开 18sht=10018 / 红果=10008）
//   PCGW_PROXY_HOST  本地流代理监听地址，默认 0.0.0.0
//   PCGW_PROXY_BASE  外部可访问的代理基址（跨机部署时填）
//   PCGW_NO_PROXY    设为 1 关闭本地流代理
//
// 站点协议（2026-12-24 真网实测）：
//   - 列表：GET /api/videos/category/{slug}?page=N&size=20；另有 /api/feed/recommend、/api/feed/today、/api/videos/long
//   - 搜索：GET /api/search?q={kw}&type=video&page=N
//   - 详情：GET /api/videos/{id}；多集剧 GET /api/videos/{id}/episodes
//   - 播放：POST /api/videos/{id}/playback 或 /api/videos/{id}/episodes/{ep}/playback，body={}
//     响应 data.streams.main / preview 为 m3u8 直链（AES-128 HLS，签名 auth_key 已内置），parse=0
//   - 响应格式：{status:1, data:{...}, msg:"", req_time:...}
//   - 图片：https://pic.bnghgs.cn/...?auth_key=...（AES-128-CBC 加密图，需解密内联为 data URI）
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
const crypto = require('crypto');
const { spawn } = require('child_process');

const SCRIPT_VERSION = '1.0.4';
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
// 封面 AES-128-CBC（与站内前端一致），加密图解密后内联为 data URI
const COVER_DISABLE = String(process.env.PCGW_COVER || '').trim() === '0';
const COVER_CONCURRENCY = Math.max(1, Math.min(16, parseInt(process.env.PCGW_COVER_CONCURRENCY || '8', 10) || 8));
const COVER_TIMEOUT = Math.max(3000, parseInt(process.env.PCGW_COVER_TIMEOUT || '10000', 10) || 10000);
const COVER_AES_KEY = Buffer.from('f5d965df75336270', 'latin1');
const COVER_AES_IV = Buffer.from('97b60394abc2fbe1', 'latin1');
// 本地流代理配置：m3u8/key/ts 全链要求 Referer=HOST
const PROXY_PORT = Number(process.env.PCGW_PROXY_PORT || 10028);
const PROXY_HOST = String(process.env.PCGW_PROXY_HOST || '0.0.0.0').trim();
const PROXY_BASE = String(process.env.PCGW_PROXY_BASE || '').trim().replace(/\/+$/, '');
const NO_PROXY = String(process.env.PCGW_NO_PROXY || '') === '1';
const IS_PROXY_PROCESS = process.argv.includes('--pcgw-stream');
let _proxySpawn = null;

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

function readBufferOf(res) {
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
      resolve(buf);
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

/** 二进制抓取（用于封面），跟随 3xx，超时/失败返回 null */
function requestBinary(url, redirectCount) {
  const depth = redirectCount || 0;
  if (depth > 4) return Promise.resolve(null);
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (_) { return resolve(null); }
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': UA,
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Referer': HOST + '/',
        'Connection': 'close',
      },
      timeout: COVER_TIMEOUT,
    }, async res => {
      try {
        const status = Number(res.statusCode) || 0;
        if (status >= 300 && status < 400 && res.headers && res.headers.location) {
          res.resume();
          return resolve(requestBinary(new URL(res.headers.location, u).href, depth + 1));
        }
        const buf = await readBufferOf(res);
        resolve(status === 200 ? buf : null);
      } catch (_) { resolve(null); }
    });
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} });
    req.on('error', () => resolve(null));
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
function sniffImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}
function decryptCoverBytes(raw) {
  const plain = sniffImageType(raw);
  if (plain) return { mime: plain, body: raw };
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', COVER_AES_KEY, COVER_AES_IV);
    decipher.setAutoPadding(false);
    const out = Buffer.concat([decipher.update(raw), decipher.final()]);
    const mime = sniffImageType(out);
    if (mime) return { mime, body: out };
  } catch (_) {}
  return null;
}
const coverCache = new Map();
async function resolveCover(url) {
  if (!url || COVER_DISABLE || !/^https?:\/\//i.test(url)) return url || '';
  if (coverCache.has(url)) return coverCache.get(url);
  const raw = await requestBinary(url);
  if (!raw) { coverCache.set(url, url); return url; }
  const decoded = decryptCoverBytes(raw);
  if (!decoded) { coverCache.set(url, url); return url; }
  const dataUri = `data:${decoded.mime};base64,${decoded.body.toString('base64')}`;
  coverCache.set(url, dataUri);
  return dataUri;
}
async function resolveCovers(list, method) {
  if (COVER_DISABLE || !Array.isArray(list) || !list.length) return list;
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const idx = cursor++;
      const item = list[idx];
      if (item && item.vod_pic) {
        try { item.vod_pic = await resolveCover(item.vod_pic); } catch (_) {}
      }
    }
  };
  const n = Math.min(COVER_CONCURRENCY, list.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
  const ok = list.filter(x => x.vod_pic && x.vod_pic.startsWith('data:')).length;
  await logI(`[${method}] 封面解密 ok=${ok}/${list.length}`);
  return list;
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
    await resolveCovers(list, 'home');
    await logI(`[home] 返回 list=${list.length} total=${((res && res.pagination) || {}).total || 0}`);
    return { class: CATEGORIES, filters: {}, list };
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
    await resolveCovers(list, 'category');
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
    await resolveCovers(list, 'search');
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
    const cover = await resolveCover(absUrl(d.cover));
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
  await logI(`[play] 开始 playId=${raw.slice(0, 80)} flag=${flag}`);
  // CDN 的 m3u8 / enc.key / .ts 均为 Access-Control-Allow-Origin: *，
  // 不返回 header，避免宿主把 URL 包进 /api/spider-source/proxy-play（30s 超时且破坏相对分片）
  if (/^https?:\/\//i.test(raw)) {
    return { url: raw, urls: [{ name: '正片', url: raw }], flag, parse: 0 };
  }
  const parsed = parsePlayId(raw);
  const id = parsed.id;
  if (!/^\d+$/.test(id)) {
    await logW(`[play] 无效 playId: ${raw}`);
    return { urls: [], flag, parse: 0 };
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
      return { urls: [], flag, parse: 0 };
    }
    let finalUrl = url;
    if (!NO_PROXY && /\.m3u8(?:[?#]|$)/i.test(url)) {
      const ok = await ensureProxy();
      if (ok) {
        finalUrl = `${detectProxyHost()}/m3u8?u=${encodeURIComponent(url)}`;
        await logI(`[play] 本地代理 ${finalUrl.slice(0, 120)}`);
      } else {
        await logW(`[play] 本地代理未就绪，回退直链`);
      }
    }
    await logI(`[play] 返回 m3u8=${finalUrl.slice(0, 120)}`);
    return { url: finalUrl, urls: [{ name: '正片', url: finalUrl }], flag, parse: 0 };
  } catch (e) {
    await logE(`[play] 失败: ${(e && e.message) || e}`);
    return { urls: [], flag, parse: 0 };
  }
}


/* ==================== 本地流代理（绕过浏览器 Origin/Referer 限制） ====================
 * CDN(yd-*-hls.bustvg.cn) 实测：m3u8/key/ts 要求 Referer=https://porncgw.com/；
 * 带 OmniBox 网页端 Origin/Referer 时主清单 567、key/ts 403，不带 Referer 时 key/ts 403。
 * OmniBox 网页端 play() 的 header 不可靠，hls.js 拉 key/ts 也不会带 play header，
 * 故由 Node 起本地代理带正确 Referer 转发并改写清单里的 key/ts 为本地地址。
 * 所有日志只写 stderr，绝不污染 stdout 的 handler JSON。
 */
function fetchUpstream(urlStr, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const req = client.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search, method: 'GET',
      headers: {
        'User-Agent': UA,
        'Referer': HOST + '/',
        'Accept': '*/*',
        'Accept-Encoding': 'identity',
        ...extraHeaders,
      },
      timeout: 20000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('上游超时')));
    req.end();
  });
}
function proxyUrl(target, base) {
  return `${base}/seg?u=${encodeURIComponent(target)}`;
}
function rewriteManifestSafe(text, origin, base) {
  return String(text)
    .replace(/URI="([^"]+)"/g, (_, u) => {
      try { return `URI="${proxyUrl(new URL(u, origin).href, base)}"`; } catch (_) { return `URI="${u}"`; }
    })
    .split('\n').map((line) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return line;
      try { return proxyUrl(new URL(t, origin).href, base); } catch (_) { return line; }
    }).join('\n');
}
async function serveProxy(req, res) {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
    'Access-Control-Allow-Headers': '*',
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let u;
  try { u = new URL(req.url || '/', 'http://localhost'); } catch (_) { res.writeHead(400, cors); return res.end('bad url'); }
  if (u.pathname === '/__health') { res.writeHead(200, cors); return res.end('ok'); }
  const target = u.searchParams.get('u') || '';
  const isManifestRoute = u.pathname === '/m3u8';
  if (!/^https?:\/\//i.test(target) || (!isManifestRoute && !/\.(?:m3u8|ts|key|m4s)(?:[?#]|$)/i.test(target))) {
    res.writeHead(400, cors); return res.end('invalid target');
  }
  const base = `${u.protocol}//${req.headers.host || '127.0.0.1:' + PROXY_PORT}`;
  try {
    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;
    const r = await fetchUpstream(target, headers);
    const ok = r.status >= 200 && r.status < 400;
    if (!ok) { res.writeHead(r.status, cors); return res.end(r.body); }
    const ct = String(r.headers['content-type'] || 'application/octet-stream');
    if (isManifestRoute || /\.m3u8(?:[?#]|$)/i.test(target) || ct.includes('mpegurl') || r.body.subarray(0, 7).toString() === '#EXTM3U') {
      const out = rewriteManifestSafe(r.body.toString('utf8'), target, base);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(out);
    }
    const outHeaders = { ...cors, 'Content-Type': ct, 'Accept-Ranges': 'bytes' };
    if (r.headers['content-range']) outHeaders['Content-Range'] = r.headers['content-range'];
    res.writeHead(r.status, outHeaders);
    return res.end(r.body);
  } catch (e) {
    res.writeHead(502, cors);
    return res.end(`proxy error: ${e.message}`);
  }
}
async function startProxyServer() {
  const server = http.createServer(serveProxy);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PROXY_PORT, PROXY_HOST, resolve);
  });
  console.error(`[${PREFIX}-proxy] listening ${PROXY_HOST}:${PROXY_PORT}`);
}
function pingProxy() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PROXY_PORT, path: '/__health', timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}
async function ensureProxy() {
  if (await pingProxy()) return true;
  if (_proxySpawn) return _proxySpawn;
  if (!PROXY_BASE && typeof __filename === 'string' && __filename) {
    _proxySpawn = (async () => {
      try {
        const child = spawn(process.execPath, [__filename, '--pcgw-stream', String(PROXY_PORT)], {
          detached: true, stdio: 'ignore', env: process.env,
        });
        child.unref();
        for (let i = 0; i < 12; i++) {
          await new Promise((r) => setTimeout(r, 200));
          if (await pingProxy()) return true;
        }
      } catch (e) { await logW(`独立代理进程拉起失败: ${e.message}`); }
      try { await startProxyServer(); return true; } catch (e) { await logW(`同进程代理监听失败: ${e.message}`); return false; }
    })().finally(() => { _proxySpawn = null; });
    return _proxySpawn;
  }
  try { await startProxyServer(); return true; } catch (e) { await logW(`代理监听失败: ${e.message}`); return false; }
}
function detectProxyHost() {
  if (PROXY_BASE) return PROXY_BASE;
  const explicit = String(process.env.HOST_IP || '').trim();
  if (explicit) return `http://${explicit}:${PROXY_PORT}`;
  return `http://127.0.0.1:${PROXY_PORT}`;
}

module.exports = { home, category, detail, search, play };
if (IS_PROXY_PROCESS) { startProxyServer().catch((e) => { console.error(e.message); process.exit(1); }); }
else { runner.run(module.exports); }
