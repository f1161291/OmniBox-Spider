/**
 * @name 瓜子影视
 * @version 1.0.1
 * @description 瓜子影视（gz360.tv）网页端采集源：分类/筛选/搜索/详情/直链播放，双 API 容灾
 * @author OmniBox
 * @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/瓜子影视.js
 *
 * v1.0.1（2026-12-23）宿主入参兼容：detail 支持 videoId，category 支持 categoryId。
 * v1.0.0（2026-12-23）初始适配：
 *   - 站点 https://gz360.tv/（海外 IP 会 301 到 gz.app 下载页），网页实际走
 *     https://haiwaiapi.1fc8ab0.com/Pc 与 https://api.1fc8ab0.com/Pc 双接口：
 *     /Search/GetCondition、/Search/GetConditionList、/Resource/GetVodInfo、
 *     /Resource/GetOnePlayList。
 *   - 播放地址来自网页剧集接口，m3u8 直链 CDN 回显 Origin 的 ACAO，
 *     故 play() 不返回 header（避免宿主 proxy-play 30s 超时）。
 *   - 环境变量：GZ360_API（逗号分隔 API 池，排内置之前）、GZ360_HOST / SITE_API、
 *     GZ360_UA、GZ360_TIMEOUT、GZ360_PAGE_SIZE、GZ360_CACHE_TTL、GZ360_DEBUG。
 */
'use strict';

let OmniBox;
try {
  OmniBox = require('omnibox_sdk');
} catch (_) {
  OmniBox = {
    log(level, message) {
      try { process.stderr.write(`[${level}] ${message}\n`); } catch (_) {}
    },
    getCache() { return null; },
    setCache() { return true; },
    deleteCache() { return true; },
    getEnv() { return undefined; }
  };
}
let runner;
try {
  runner = require('spider_runner');
} catch (_) {
  runner = { run() {} };
}

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const crypto = require('crypto');

const SCRIPT_NAME = '瓜子影视';
const PREFIX = '[gz360]';
const DEFAULT_SITE = 'https://gz360.tv';
const API_BUILTIN = [
  'https://haiwaiapi.1fc8ab0.com/Pc',
  'https://api.1fc8ab0.com/Pc'
];
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ENV_KEYS = ['GZ360_API', 'GZ360_HOST', 'SITE_API', 'GZ360_UA', 'GZ360_TIMEOUT', 'GZ360_PAGE_SIZE', 'GZ360_CACHE_TTL', 'GZ360_DEBUG'];

let cfg = null;
let preferredApi = '';
const pageMemCache = new Map();

function readEnv() {
  const env = Object.assign({}, process.env);
  if (typeof OmniBox.getEnv === 'function') {
    for (const k of ENV_KEYS) {
      try {
        const v = OmniBox.getEnv(k);
        if (v !== undefined && v !== null && v !== '' && !env[k]) env[k] = String(v);
      } catch (_) {}
    }
  }
  const apiList = [];
  for (const part of String(env.GZ360_API || '').split(/[,，\s]+/)) {
    const u = normalizeBase(part);
    if (u && !apiList.includes(u)) apiList.push(u);
  }
  for (const u of API_BUILTIN) {
    if (!apiList.includes(u)) apiList.push(u);
  }
  const host = normalizeBase(env.GZ360_HOST || env.SITE_API || DEFAULT_SITE) || DEFAULT_SITE;
  const timeout = Math.max(2000, Math.min(60000, Number(env.GZ360_TIMEOUT) || 15000));
  const pageSize = Math.max(1, Math.min(50, Number(env.GZ360_PAGE_SIZE) || 20));
  const cacheTtl = Math.max(0, Math.min(3600, Number(env.GZ360_CACHE_TTL) || 120));
  return {
    site: host,
    apis: apiList,
    ua: env.GZ360_UA || DEFAULT_UA,
    timeout,
    pageSize,
    cacheTtl,
    debug: /^(1|true|yes)$/i.test(String(env.GZ360_DEBUG || ''))
  };
}

function normalizeBase(v) {
  const s = String(v || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s]+$/i.test(s) ? s : '';
}

function ensureConfig() {
  if (!cfg) cfg = readEnv();
  return cfg;
}

function log(level, method, message) {
  const line = `${PREFIX}[${method}] ${message}`;
  try { process.stderr.write(`[${level}] ${line}\n`); } catch (_) {}
  try {
    Promise.resolve(OmniBox.log(level, line)).catch(() => {});
  } catch (_) {}
}

function md5(s) {
  return crypto.createHash('md5').update(String(s)).digest('hex').slice(0, 16);
}

function text(v) {
  return v == null ? '' : String(v).trim();
}

function pageNumber(v) {
  const n = Number.parseInt(v, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : 1;
}

function mediaUrl(v) {
  try {
    const u = new URL(text(v));
    return /^https?:$/.test(u.protocol) ? u.href : '';
  } catch (_) {
    return '';
  }
}

function decodeBody(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  try {
    if (enc === 'gzip') return zlib.gunzipSync(buf).toString('utf8');
    if (enc === 'deflate') return zlib.inflateSync(buf).toString('utf8');
    if (enc === 'br') return zlib.brotliDecompressSync(buf).toString('utf8');
  } catch (_) {}
  return buf.toString('utf8');
}

function rawPost(urlStr, bodyStr, timeout) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const lib = u.protocol === 'http:' ? http : https;
    const payload = Buffer.from(bodyStr, 'utf8');
    const req = lib.request(u, {
      method: 'POST',
      headers: {
        'User-Agent': ensureConfig().ua,
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/plain, */*',
        'Content-Length': payload.length,
        'Connection': 'close'
      },
      timeout
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ status, location: res.headers.location, body: '' });
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status, location: '', headers: res.headers || {}, body: decodeBody(buf, res.headers['content-encoding']) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(payload);
  });
}

async function apiRequest(path, payload, method, redirectCount) {
  const c = ensureConfig();
  const body = JSON.stringify(payload || {});
  const redirects = redirectCount || 0;
  const order = preferredApi ? [preferredApi, ...c.apis.filter((u) => u !== preferredApi)] : c.apis;
  let lastErr = '';
  for (const base of order) {
    const url = base + path;
    try {
      const res = await rawPost(url, body, c.timeout);
      if (res.status >= 300 && res.status < 400 && res.location && redirects < 4) {
        const next = res.location.startsWith('/') ? new URL(res.location, url).href : res.location;
        const r2 = await rawPost(next, body, c.timeout);
        if (r2.status === 200) {
          let j2;
          try { j2 = JSON.parse(r2.body); } catch (_) { j2 = null; }
          if (j2 && Number(j2.code) === 200 && j2.data && typeof j2.data === 'object') return j2.data;
        }
        lastErr = `redirect HTTP ${r2.status}`;
        continue;
      }
      if (res.status !== 200) {
        lastErr = `HTTP ${res.status}`;
        log('warn', method, `接口失败 ${url} ${lastErr}`);
        continue;
      }
      let json;
      try { json = JSON.parse(res.body); } catch (_) {
        lastErr = 'JSON 解析失败';
        log('warn', method, `接口返回非 JSON ${url}`);
        continue;
      }
      if (Number(json.code) !== 200 || !json.data || typeof json.data !== 'object') {
        lastErr = `code=${json.code} msg=${json.msg || ''}`;
        log('warn', method, `接口业务错误 ${url} ${lastErr}`);
        continue;
      }
      if (base !== preferredApi) {
        preferredApi = base;
        log('info', method, `切换接口 base=${base}`);
      }
      return json.data;
    } catch (e) {
      lastErr = e && e.message ? e.message : String(e);
      log('warn', method, `接口异常 ${url} ${lastErr}`);
    }
  }
  throw new Error(`瓜子影视接口全部失败 ${path}: ${lastErr}`);
}

async function getCachedJson(key, ttl, producer, method) {
  const c = ensureConfig();
  const safeKey = key.length > 120 ? key.slice(0, 60) + ':' + md5(key) : key;
  const fullKey = 'gz360:' + safeKey;
  if (ttl > 0) {
    const mem = pageMemCache.get(fullKey);
    if (mem && mem.expires > Date.now()) return mem.value;
    try {
      const saved = await OmniBox.getCache(fullKey);
      if (saved) {
        let val = saved;
        if (typeof saved === 'string') {
          try { val = JSON.parse(saved); } catch (_) { val = null; }
        }
        if (val) {
          pageMemCache.set(fullKey, { expires: Date.now() + ttl * 1000, value: val });
          if (c.debug) log('info', method, `SDK 缓存命中 ${fullKey}`);
          return val;
        }
      }
    } catch (_) {}
  }
  const value = await producer();
  if (ttl > 0) {
    pageMemCache.set(fullKey, { expires: Date.now() + ttl * 1000, value });
    try {
      await OmniBox.setCache(fullKey, JSON.stringify(value), ttl);
    } catch (_) {}
  }
  return value;
}

function filterGroup(key, name, entries) {
  const values = [];
  const list = Array.isArray(entries) ? entries : Object.values(entries || {});
  for (const entry of list) {
    if (!entry || entry.value == null || !text(entry.name)) continue;
    const raw = text(entry.value);
    const v = raw === '0' ? '' : raw;
    if (!values.some((x) => x.v === v)) {
      values.push({ n: v === '' ? '全部' : text(entry.name), v });
    }
  }
  if (key !== 'sort' && !values.some((x) => x.v === '')) {
    values.unshift({ n: '全部', v: '' });
  }
  if (values.length <= 1) return null;
  return { key, name, init: key === 'sort' ? (values[0] || {}).v || '' : '', value: values };
}

function getCondition(method) {
  return getCachedJson('cond', 300, () => apiRequest('/Search/GetCondition', {}, method), method);
}

function remarks(item) {
  const supplied = text(item.new_continue || item.vod_remarks);
  if (supplied) return supplied;
  const count = text(item.vod_continu || item.d_total);
  if (count && !/^[0-9]+$/.test(count)) return count;
  const type = text(item.t_id || item.d_type || item.cid);
  if (type === '1') return '电影';
  if (text(item.vod_title)) return text(item.vod_title);
  if (!Number(count)) return '';
  const unit = type === '3' ? '期' : '集';
  return item.is_end === true || item.is_end === 'true' || item.is_end === 1
    ? `全${count}${unit}` : `更新至${count}${unit}`;
}

function toVideoItem(item) {
  return {
    vod_id: text(item.vod_id),
    vod_name: text(item.vod_name),
    vod_pic: text(item.vod_pic || item.pic),
    vod_remarks: remarks(item)
  };
}

function getList(tid, page, filters, keywords, method) {
  const c = ensureConfig();
  const f = filters || {};
  const sortRaw = text(f.sort);
  const sort = sortRaw === 'd_hits' ? 'd_score' : sortRaw;
  const payload = {
    tid: String(tid || '0'),
    class: text(f.class) || '0',
    area: text(f.area) || '0',
    year: text(f.year) || '0',
    sort: ['d_id', 'd_addtime', 'd_score'].includes(sort) ? sort : 'd_id',
    keywords: text(keywords),
    page,
    pageSize: c.pageSize
  };
  const cacheKey = 'list:' + md5(JSON.stringify(payload));
  return getCachedJson(cacheKey, c.cacheTtl, () => apiRequest('/Search/GetConditionList', payload, method), method)
    .then((data) => {
      if (!Array.isArray(data.list)) throw new Error('瓜子影视列表数据无效');
      const total = Math.max(0, Number(data.total) || 0);
      const limit = Number(data.pageSize) > 0 ? Number(data.pageSize) : c.pageSize;
      const result = {
        page: pageNumber(data.page || page),
        pagecount: Math.ceil(total / limit),
        limit,
        total,
        list: data.list.filter((it) => it && it.vod_id).map(toVideoItem)
      };
      log('info', method, `list tid=${payload.tid} kw=${payload.keywords || '-'} page=${result.page}/${result.pagecount} total=${total} count=${result.list.length}`);
      return result;
    });
}

function emptyPage(page) {
  return { page, pagecount: 0, limit: ensureConfig().pageSize, total: 0, list: [] };
}

async function home(params, context) {
  try {
    log('info', 'home', `params=${JSON.stringify(params || {})}`);
    const data = await getCondition('home');
    if (!Array.isArray(data.column)) throw new Error('瓜子影视分类数据无效');
    const classes = [];
    const filters = {};
    for (const column of data.column) {
      const id = text(column.value);
      if (!/^[0-9]+$/.test(id) || id === '0' || id === '75' || !text(column.name)) continue;
      classes.push({ type_id: id, type_name: text(column.name) });
      filters[id] = [
        filterGroup('class', '类型', column.class),
        filterGroup('area', '地区', data.area),
        filterGroup('year', '年份', data.year),
        filterGroup('sort', '排序', data.sort)
      ].filter(Boolean);
    }
    let list = [];
    try {
      const res = await getList('0', 1, {}, '', 'home');
      list = res.list;
    } catch (e) {
      log('warn', 'home', `首页推荐列表失败 ${e.message}`);
    }
    log('info', 'home', `class=${classes.length} filters=${Object.keys(filters).length} list=${list.length}`);
    return { class: classes, filters, list };
  } catch (e) {
    log('error', 'home', `失败 ${e && e.message ? e.message : e}`);
    return { class: [], filters: {}, list: [] };
  }
}

async function category(params, context) {
  try {
    const p = params || {};
    const typeId = text(p.categoryId || p.type_id || p.id || p.category_id);
    const page = pageNumber(p.page);
    const filters = p.filters || p.extend || p.ext || {};
    log('info', 'category', `type_id=${typeId} page=${page} filters=${JSON.stringify(filters)}`);
    if (!/^[1-9][0-9]*$/.test(typeId) || typeId === '75') return emptyPage(page);
    return await getList(typeId, page, filters, '', 'category');
  } catch (e) {
    log('error', 'category', `失败 ${e && e.message ? e.message : e}`);
    return emptyPage(pageNumber((params || {}).page));
  }
}

async function search(params, context) {
  try {
    const p = params || {};
    const kw = text(p.keyword || p.wd || p.key);
    const page = pageNumber(p.page);
    log('info', 'search', `keyword=${kw} page=${page}`);
    if (!kw) return emptyPage(page);
    return await getList('0', page, {}, kw, 'search');
  } catch (e) {
    log('error', 'search', `失败 ${e && e.message ? e.message : e}`);
    return emptyPage(pageNumber((params || {}).page));
  }
}

function encodePlayId(vodId, vurlId, url) {
  return 'gz360:' + Buffer.from(JSON.stringify({ v: String(vodId), u: String(vurlId), url: String(url || '') })).toString('base64url');
}

function decodePlayId(value) {
  const s = text(value);
  if (!s.startsWith('gz360:')) return null;
  try {
    const o = JSON.parse(Buffer.from(s.slice(6), 'base64url').toString('utf8'));
    if (!/^[1-9][0-9]*$/.test(String(o.v || '')) || !/^[1-9][0-9]*$/.test(String(o.u || ''))) return null;
    return { vodId: String(o.v), vurlId: String(o.u), url: mediaUrl(o.url) };
  } catch (_) {
    return null;
  }
}

function cleanEpisodeName(v) {
  return text(v).replace(/[$#]/g, (m) => (m === '$' ? '＄' : '＃'));
}

function pickPlaylistUrls(playlist) {
  const urls = Array.isArray(playlist && playlist.urls) ? playlist.urls : [];
  return urls.filter((it) => it && ![true, 1, '1'].includes(it.isApp)
    && /^[1-9][0-9]*$/.test(text(it.vurl_id)) && mediaUrl(it.url));
}

async function getPlaylist(vodId, method) {
  return getCachedJson('playlist:' + vodId, 60,
    () => apiRequest('/Resource/GetOnePlayList', { vod_id: String(vodId), page: 1, pageSize: 0 }, method), method);
}

function safePic(v) {
  const u = mediaUrl(v);
  // 上游偶发把 pic 截断成 "https://.../quality=80,height=319/"，只保留带图片扩展名的完整地址
  return /\.(jpe?g|png|webp|gif)(?:\?[^#]*)?$/i.test(u) ? u : '';
}

async function fallbackPic(vodId, vodName, method) {
  const name = text(vodName);
  if (!name) return '';
  try {
    const data = await apiRequest('/Search/GetConditionList', {
      tid: '0', class: '0', area: '0', year: '0', sort: 'd_id',
      keywords: name, page: 1, pageSize: 20
    }, method);
    const hit = (Array.isArray(data.list) ? data.list : [])
      .find((it) => it && (text(it.vod_id) === String(vodId) || text(it.vod_name) === name));
    const pic = safePic(hit && (hit.vod_pic || hit.pic));
    if (pic) log('info', method, `详情封面回退列表接口成功 vod=${vodId}`);
    return pic;
  } catch (e) {
    log('warn', method, `详情封面回退失败 ${e && e.message ? e.message : e}`);
    return '';
  }
}

async function detail(params, context) {
  try {
    const p = params || {};
    const rawInput = String(p.videoId || p.video_id || p.vod_id || p.vodId || p.id || p.ids || '').trim();
    const raw = rawInput.split('/')[0].trim();
    const vodId = /^[1-9][0-9]*$/.test(raw) ? raw : '';
    log('info', 'detail', `vod_id=${vodId} raw=${rawInput}`);
    if (!vodId) return { list: [] };
    const [infoRes, plRes] = await Promise.allSettled([
      apiRequest('/Resource/GetVodInfo', { vod_id: vodId }, 'detail'),
      getPlaylist(vodId, 'detail')
    ]);
    if (infoRes.status === 'rejected') {
      log('error', 'detail', `GetVodInfo 失败 ${infoRes.reason && infoRes.reason.message}`);
      return { list: [] };
    }
    if (plRes.status === 'rejected') {
      log('warn', 'detail', `GetOnePlayList 失败 ${plRes.reason && plRes.reason.message}`);
    }
    const vod = (infoRes.value && infoRes.value.vodInfo) || {};
    if (!vod.vod_id) return { list: [] };
    const episodes = [];
    const seen = new Set();
    for (const item of pickPlaylistUrls(plRes.status === 'fulfilled' ? plRes.value : null)) {
      const vurlId = text(item.vurl_id);
      if (seen.has(vurlId)) continue;
      seen.add(vurlId);
      const name = cleanEpisodeName(item.name || `第${episodes.length + 1}集`);
      episodes.push({ name, playId: encodePlayId(vodId, vurlId, item.url) });
    }
    const yearRaw = text(vod.vod_year).slice(0, 4);
    const tags = Array.isArray(vod.videoTag) ? vod.videoTag : [];
    let pic = safePic(vod.pic || vod.vod_pic);
    if (!pic) pic = await fallbackPic(vodId, vod.vod_name, 'detail');
    const result = {
      vod_id: vodId,
      vod_name: text(vod.vod_name),
      vod_pic: pic,
      vod_content: text(vod.vod_use_content || vod.vod_content),
      vod_year: /^(19|20)[0-9]{2}$/.test(yearRaw) ? yearRaw : '',
      vod_area: text(vod.vod_area),
      vod_actor: text(vod.vod_actor),
      vod_director: text(vod.vod_director || vod.vod_directed),
      vod_remarks: remarks(vod),
      type_name: text(tags[0]),
      vod_play_sources: episodes.length ? [{ name: '瓜子网页', episodes }] : [],
      vod_play_from: episodes.length ? '瓜子网页' : '',
      vod_play_url: episodes.map((e) => `${e.name}$${e.playId}`).join('#')
    };
    log('info', 'detail', `name=${result.vod_name} episodes=${episodes.length} pic=${result.vod_pic ? 'yes' : 'no'}`);
    return { list: [result] };
  } catch (e) {
    log('error', 'detail', `失败 ${e && e.message ? e.message : e}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const p = params || {};
  const playId = text(p.playId || p.id || p.url || p.videoId || p.video_id || p.vod_id || p.vodId);
  log('info', 'play', `playId=${playId.slice(0, 160)}`);
  try {
    const direct = mediaUrl(playId);
    if (direct && /^gz360:/i.test(playId) === false) {
      return { urls: [{ name: '播放', url: direct }], flag: '瓜子网页', parse: 0 };
    }
    const decoded = decodePlayId(playId);
    if (!decoded) {
      if (direct) return { urls: [{ name: '播放', url: direct }], flag: '瓜子网页', parse: 0 };
      log('warn', 'play', `无法解析 playId=${playId.slice(0, 120)}`);
      return { urls: [], flag: '瓜子网页', parse: 0 };
    }
    let freshUrl = '';
    try {
      const pl = await getPlaylist(decoded.vodId, 'play');
      const list = pickPlaylistUrls(pl);
      const hit = list.find((it) => text(it.vurl_id) === decoded.vurlId);
      if (hit) freshUrl = mediaUrl(hit.url);
      log('info', 'play', `刷新剧集 vod=${decoded.vodId} vurl=${decoded.vurlId} urls=${list.length} hit=${!!hit}`);
    } catch (e) {
      log('warn', 'play', `刷新剧集失败，回退嵌入地址 ${e && e.message ? e.message : e}`);
    }
    const url = freshUrl || decoded.url;
    if (!url) {
      log('error', 'play', '无可用播放地址');
      return { urls: [], flag: '瓜子网页', parse: 0 };
    }
    log('info', 'play', `url=${url.slice(0, 160)}`);
    return { urls: [{ name: '播放', url }], flag: '瓜子网页', parse: 0 };
  } catch (e) {
    log('error', 'play', `失败 ${e && e.message ? e.message : e}`);
    return { urls: [], flag: '瓜子网页', parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
