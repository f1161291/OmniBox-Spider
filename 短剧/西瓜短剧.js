// @name 西瓜短剧
// @author 宝宝巴士
// @description 西瓜短剧(xiguaduanju.com) 采集源：Vue SPA + API v3（运行时从站点 config.js 动态读 API base，支持 XG_API_BASE 覆盖）；二级菜单（分类+排序）；首页/分类/搜索/详情/播放（m3u8）；游客/ Bearer 认证
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/短剧/西瓜短剧.js
// @dependencies axios,cheerio
/**
 * ============ 西瓜短剧（xiguaduanju.com）OmniBox 采集源 ============
 * 【站点事实（2026-11-24 实测）】
 *   Vue SPA（QuickDrama），主站 xiguaduanju.com 可访问，后端 API 独立域名。
 *   - /config.js 运行时注入 window.__ENV__.API_ENDPOINT（默认 api.djjz.xss16.com/api/v3）
 *     与 ZONE=XIGUADUANJU。该域名可能变更/下线，故脚本每次动态读取 config.js，
 *     并支持 XG_API_BASE / XG_ZONE 环境变量覆盖。
 *   - API（X-Zone header，可选 Authorization: Bearer）：
 *       GET /dramas?limit=&cursor=&q=&categorySlug=&sort=
 *       GET /dramas/{id}
 *       GET /dramas/{id}/watch?index=N  → episode.hlsUrl（m3u8）
 *       POST /auth/guest → access_token（游客）
 *   - 分类：都市/古装/甜宠/逆袭/悬疑/重生/战神/豪门
 */
const axios = require('axios');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[xgdj]';
const UA = String(process.env.XG_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SITE = String(process.env.XG_SITE || 'https://xiguaduanju.com').replace(/\/+$/, '');
const TIMEOUT = Math.max(5000, Number(process.env.XG_TIMEOUT || 15000) || 15000);
const CACHE_TTL = Math.max(30, Number(process.env.XG_CACHE_TTL || 300) || 300);

// 二级菜单：分类 + 排序
const CATEGORIES = [
  ['都市','urban'], ['古装','costume'], ['甜宠','sweet'], ['逆袭','counterattack'],
  ['悬疑','suspense'], ['重生','rebirth'], ['战神','warlord'], ['豪门','rich'],
];
const SORTS = [['最新','latest'], ['最热','hot'], ['高分','topRated'], ['播放最多','plays']];
const TOP_CLASSES = [
  { type_id: 'all', type_name: '全部' },
  ...CATEGORIES.map(([name, slug]) => ({ type_id: `cat:${slug}`, type_name: name })),
];
function buildClassFilters() {
  const filters = {};
  filters['all'] = [{ key: 'sort', name: '排序', init: 'hot', value: SORTS.map(([name, value]) => ({ name, value })) }];
  for (const [name, slug] of CATEGORIES) {
    filters[`cat:${slug}`] = [{ key: 'sort', name: '排序', init: 'hot', value: SORTS.map(([n, v]) => ({ name: n, value: v })) }];
  }
  return filters;
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'object') return String(v.title || v.name || v.id || '').trim();
  return String(v).trim();
}
function safeInt(v, d = 0) { const n = Number.parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : d; }

let _apiBase = '';
let _zone = String(process.env.XG_ZONE || 'XIGUADUANJU');
let _token = '';
let _configAt = 0;

/** 从站点 config.js 动态读 API base / zone（带 10 分钟缓存） */
async function ensureApiBase(force) {
  if (process.env.XG_API_BASE) { _apiBase = String(process.env.XG_API_BASE).replace(/\/+$/, ''); return _apiBase; }
  if (_apiBase && !force && Date.now() - _configAt < 10 * 60 * 1000) return _apiBase;
  try {
    const res = await axios.get(`${SITE}/config.js`, { timeout: TIMEOUT, validateStatus: () => true, headers: { 'User-Agent': UA } });
    const body = typeof res.data === 'string' ? res.data : '';
    const m = body.match(/window\.__ENV__\s*=\s*(\{[\s\S]*?\})\s*;?/);
    if (m) {
      const env = JSON.parse(m[1]);
      const base = env.VITE_API_BASE || env.API_ENDPOINT || '';
      if (base) { _apiBase = String(base).replace(/\/+$/, ''); _configAt = Date.now(); }
      if (env.VITE_DEFAULT_ZONE || env.ZONE) _zone = String(env.VITE_DEFAULT_ZONE || env.ZONE);
    }
  } catch (e) { log('warn', `读取 config.js 失败: ${e.message}`); }
  return _apiBase;
}

/** 统一 API 请求（X-Zone + 可选 Bearer，失败自动刷新 config/token） */
async function apiGet(path, params = {}, retry = 1) {
  const base = await ensureApiBase(retry === 0);
  if (!base) throw new Error('无法获取 API base（config.js 读取失败，请设置 XG_API_BASE）');
  const headers = { 'User-Agent': UA, Accept: 'application/json', 'X-Zone': _zone };
  if (_token) headers.Authorization = `Bearer ${_token}`;
  try {
    const res = await axios.get(`${base}${path}`, {
      timeout: TIMEOUT, validateStatus: () => true, params, headers,
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    let json = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    if (json && json.status === false) throw new Error(json.message || 'API status=false');
    return json;
  } catch (e) {
    if (retry > 0 && /401|403|HTTP 4|ECONN|ENOTFOUND|EAI_AGAIN/i.test(e.message)) {
      _apiBase = ''; _token = '';
      try { await ensureGuest(); } catch (_) {}
      return apiGet(path, params, retry - 1);
    }
    throw e;
  }
}

/** 游客登录拿 token（失败不影响主流程，部分接口允许匿名） */
async function ensureGuest() {
  if (_token) return _token;
  try {
    const base = await ensureApiBase();
    const res = await axios.post(`${base}/auth/guest`, {}, {
      timeout: TIMEOUT, validateStatus: () => true,
      headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Zone': _zone, 'Content-Type': 'application/json' },
    });
    const json = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    _token = String(json && (json.access_token || json.token) || '');
  } catch (_) {}
  return _token;
}

function toVod(item) {
  if (!item) return null;
  return {
    vod_id: String(item.id || item.slug || ''),
    vod_name: text(item.title || item.name),
    vod_pic: text(item.cover || item.poster || ''),
    vod_remarks: item.totalEpisodes ? `全${item.totalEpisodes}集` : '',
    vod_content: text(item.description || item.desc || ''),
    vod_douban_score: item.rating ? String(item.rating) : '',
    vod_play_from: '',
    vod_play_url: '',
  };
}
function extractList(json) {
  if (!json) return [];
  const d = json.data !== undefined ? json.data : json;
  let arr = Array.isArray(d) ? d : (d && (d.list || d.items || d.dramas || d.results));
  if (!Array.isArray(arr) && d && typeof d === 'object') {
    arr = Object.values(d).find((v) => Array.isArray(v) && v.length && v[0] && (v[0].id || v[0].title));
  }
  return Array.isArray(arr) ? arr : [];
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    await ensureGuest();
    const json = await apiGet('/dramas', { limit: 60, sort: 'hot' });
    const list = extractList(json).map(toVod).filter(Boolean);
    log('info', `home list=${list.length}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  let categoryId = String(p.categoryId || p.type_id || 'all').trim();
  const page = Math.max(1, safeInt(p.page || p.pg, 1));
  const filters = p.filters || p.extend || p.ext || {};
  const sort = String(filters.sort || 'hot').trim();
  try {
    await ensureGuest();
    const qs = { limit: 30, sort, page };
    if (categoryId.startsWith('cat:')) qs.categorySlug = categoryId.slice(4);
    // 该 API 用 cursor 分页，page 转为 cursor offset 近似：先取足够条再切片
    const json = await apiGet('/dramas', qs);
    let list = extractList(json).map(toVod).filter(Boolean);
    log('info', `category ${categoryId} page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 30 ? page + 1 : page, total: list.length, limit: 30, list };
  } catch (e) {
    log('error', `category ${categoryId} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const keyword = String(p.keyword || p.wd || p.q || '').trim();
  if (!keyword) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    await ensureGuest();
    const json = await apiGet('/dramas', { q: keyword, limit: 60 });
    const list = extractList(json).map(toVod).filter(Boolean);
    log('info', `search "${keyword}" list=${list.length}`);
    return { page: 1, pagecount: list.length >= 60 ? 2 : 1, total: list.length, limit: 60, list };
  } catch (e) {
    log('error', `search ${keyword} ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    await ensureGuest();
    const json = await apiGet(`/dramas/${encodeURIComponent(raw)}`);
    const d = (json && json.data) || json || {};
    const vod = toVod(d) || {};
    const episodes = Array.isArray(d.episodes) ? d.episodes : [];
    const eps = episodes.map((ep) => ({
      name: text(ep.title) || `第${ep.index || ep.id || ''}集`,
      playId: `${raw}|${ep.index || 1}`,
    }));
    if (!eps.length) eps.push({ name: '正片', playId: `${raw}|1` });
    vod.vod_play_from = '默认线路';
    vod.vod_play_url = eps.map((e) => `${e.name}$${e.playId}`).join('#');
    vod.vod_play_sources = [{ name: '默认线路', episodes: eps }];
    log('info', `detail ${raw} name=${vod.vod_name} eps=${eps.length}`);
    return { list: [vod] };
  } catch (e) {
    log('error', `detail ${raw} ${e.message}`);
    return { list: [] };
  }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    await ensureGuest();
    const [id, index] = raw.split('|');
    const json = await apiGet(`/dramas/${encodeURIComponent(id)}/watch`, { index: index || 1 });
    const w = (json && json.data) || json || {};
    const ep = w.episode || {};
    const url = text(ep.hlsUrl || ep.videoUrl || ep.url || w.hlsUrl || w.url);
    if (!url) throw new Error('watch 未返回播放地址');
    log('info', `play ${raw} url=${url.slice(0, 100)}`);
    return {
      urls: [{ name: '正片', url }], flag: 'default',
      header: { 'User-Agent': UA, Referer: `${SITE}/` }, parse: 0, danmaku: '',
    };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
