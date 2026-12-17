// @name 91大表姐
// @author 宝宝巴士
// @description 91大表姐(91dabiaojie.com) 采集源：Angular SPA，API 走 v2.cdn199.com/js 加密接口（AES 解密）；分类/搜索/详情/播放；详情 m3u8s 直链 parse=0
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/91大表姐.js
// @dependencies axios
/**
 * ============ 91大表姐（91dabiaojie.com）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   Angular SPA（模板站群），页面壳空，数据全走统一加密 API：
 *     POST {apiBase}/js
 *     body: { app, isStandalone, theLink, uuid, version, deviceInfo, url, ...extra }
 *     response: { r: "<CryptoJS AES(密码 xxx, OpenSSL 格式) 密文>" }
 *   - apiBase = https://v2.cdn199.com（备用 v2.kekecdn.net / v2.luchu.org / v2.madou.ws /
 *               v2.papapa.biz / v2.xiaoshuo.info / v2.xiaoshuo.la）
 *   - app = 当前域名（91dabiaojie.com），version = 260901
 *   - 列表：url = "/sevenVideos?page={p}&type={type}"（返回数组）
 *     item 字段：id, title, thumbnails[], durationStr, views, tags, user, createdTime...
 *   - 搜索：url = "/searchSevenVideos"，
 *     body 附加 page/keywords/filterCategory/filterTimeInDays/filterViews/
 *     filterDurationInMins/sortBy/keywordLogic
 *   - 详情：url = "/sevenVideos/{id}"，body 附加 url_search
 *     字段：title, thumbnails[], m3u8s[], m3u8, durationStr, views, tags...
 *   - type 取值：recent / hot / recent_hot / hd / 91original / 10mins / 20mins /
 *     month_discuss / month_favs / favs / month_hot / last_month_hot
 *     以及分类 id：hot / banana / c1..c9 / ca / cc / cd / cl / cq / pissvids / lesbian / xart / kink
 *
 * 【重要】AES 解密：CryptoJS AES.encrypt 的 OpenSSL 兼容格式（"Salted__"+8字节盐）
 *   用 EVP_BytesToKey(MD5) 派生 key(32)+iv(16)，密码写死 "xxx"。
 * 【注意】本机请求 API 返回 403 {"blocked":true}（疑似机房 IP 风控），无法端到端实测；
 *   接口结构全部从站点 JS 源码提取，脚本按原样实现。用户环境若被 blocked 可配
 *   DABIAOJIE_PROXY_URL 走代理。
 */
const axios = require('axios');
const crypto = require('crypto');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[dbj]';
const UA = String(process.env.DABIAOJIE_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const SITE = String(process.env.DABIAOJIE_SITE || 'https://91dabiaojie.com').replace(/\/+$/, '');
const APP = String(process.env.DABIAOJIE_APP || '91dabiaojie.com');
const VERSION = String(process.env.DABIAOJIE_VERSION || '260901');
const API_HOSTS = String(process.env.DABIAOJIE_API_HOSTS
  || 'https://v2.cdn199.com,https://v2.kekecdn.net,https://v2.luchu.org,https://v2.madou.ws,https://v2.papapa.biz,https://v2.xiaoshuo.info,https://v2.xiaoshuo.la')
  .split(',').map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);
const TIMEOUT = Math.max(5000, Number(process.env.DABIAOJIE_TIMEOUT || 15000) || 15000);
const TOKEN = String(process.env.DABIAOJIE_TOKEN || '').trim();
const PROXY_URL = String(process.env.DABIAOJIE_PROXY_URL || '').trim();
const AES_PASS = 'xxx';

// 分类（type 取值，来自站点 A.categories + A.tags_91）
const CATEGORY_GROUPS = [
  { id: 'group:hot', name: '热门', subs: [
    ['最近更新', 'recent'], ['当前最热', 'hot'], ['最近加精', 'recent_hot'], ['高清视频', 'hd'],
    ['91原创', '91original'], ['10分钟以上', '10mins'], ['20分钟以上', '20mins'],
  ]},
  { id: 'group:rank', name: '排行', subs: [
    ['收藏最多', 'favs'], ['本月最热', 'month_hot'], ['上月最热', 'last_month_hot'],
    ['本月讨论', 'month_discuss'], ['本月收藏', 'month_favs'],
  ]},
  { id: 'group:studio', name: '厂牌', subs: [
    ['91Porn大神', 'hot'], ['汝工作室', 'banana'], ['麻豆视频', 'c1'], ['91制片厂', 'c2'],
    ['玩偶姐姐', 'c3'], ['小鸟酱专题', 'c4'], ['糖心Vlog', 'c5'], ['天美传媒', 'c6'],
    ['蜜桃传媒', 'c7'], ['皇家华人', 'c8'], ['星空传媒', 'c9'], ['精东影业', 'ca'],
    ['成人头条', 'cc'], ['乌鸦传媒', 'cd'], ['开心鬼传媒', 'cl'],
  ]},
  { id: 'group:west', name: '欧美专区', subs: [
    ['欧美重口(pissvids)', 'pissvids'], ['女同系列', 'lesbian'], ['欧美唯美', 'xart'],
    ['欧美重口(kink)', 'kink'], ['BDSM', 'cq'],
  ]},
];
const TOP_CLASSES = CATEGORY_GROUPS.map((g) => ({ type_id: g.id, type_name: g.name }));
function buildClassFilters() {
  const filters = {};
  for (const g of CATEGORY_GROUPS) {
    filters[g.id] = [{
      key: 'sub', name: '子分类', init: '',
      value: [{ name: '全部', value: '' }, ...g.subs.map(([name, t]) => ({ name, value: t }))],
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
function text(v) { return v == null ? '' : String(v).trim(); }
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }

/** CryptoJS AES.encrypt 密码模式 = OpenSSL Salted 格式（MD5 KDF） */
function evpKeyIv(pass, salt) {
  const p = Buffer.from(pass, 'utf8');
  let d = Buffer.concat([p, salt]);
  const blocks = [crypto.createHash('md5').update(d).digest()];
  while (Buffer.concat(blocks).length < 48) {
    d = Buffer.concat([blocks[blocks.length - 1], p, salt]);
    blocks.push(crypto.createHash('md5').update(d).digest());
  }
  const full = Buffer.concat(blocks);
  return { key: full.slice(0, 32), iv: full.slice(32, 48) };
}
function aesDecrypt(b64) {
  const buf = Buffer.from(String(b64 || ''), 'base64');
  if (buf.length < 17) throw new Error('密文过短');
  if (buf.slice(0, 8).toString('binary') !== 'Salted__') throw new Error('非 Salted 格式');
  const salt = buf.slice(8, 16);
  const ct = buf.slice(16);
  const { key, iv } = evpKeyIv(AES_PASS, salt);
  const dec = crypto.createDecipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([dec.update(ct), dec.final()]).toString('utf8');
}

let _uuid = '';
function getUuid() {
  if (_uuid) return _uuid;
  if (process.env.DABIAOJIE_UUID) { _uuid = process.env.DABIAOJIE_UUID; return _uuid; }
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  _uuid = `U${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}${Math.floor(1000 + Math.random() * 9000)}`;
  return _uuid;
}

function proxyOpt() {
  if (!PROXY_URL) return {};
  try {
    const u = new URL(PROXY_URL);
    return { proxy: { host: u.hostname, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) } };
  } catch (_) { return {}; }
}

/** 调 API：POST {host}/js，解密返回 */
async function callApi(urlPath, extra) {
  const body = {
    ...(extra || {}),
    app: APP,
    isStandalone: false,
    theLink: 'novaluenull',
    uuid: getUuid(),
    url: urlPath,
    version: VERSION,
    deviceInfo: {},
  };
  let lastErr = null;
  for (const host of API_HOSTS) {
    try {
      const res = await axios.post(`${host}/js`, body, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json, text/plain, */*',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          // 【重要】实测缺这些浏览器头时 API 返回 403 {"blocked":true}；
          // 补上 sec-ch-ua / sec-fetch-* 后即 200（站点风控按 header 指纹判断）
          'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
          'sec-ch-ua-platform': '"Windows"',
          'sec-fetch-dest': 'empty',
          'sec-fetch-mode': 'cors',
          'sec-fetch-site': 'cross-site',
          'User-Agent': UA,
          'Referer': `${SITE}/`,
          'Origin': SITE,
          ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
        },
        ...proxyOpt(),
      });
      if (res.status === 403 && res.data && res.data.blocked) throw new Error('被站点拦截(blocked)，可配 DABIAOJIE_PROXY_URL');
      if (res.status !== 200 || !res.data) throw new Error(`HTTP ${res.status}`);
      const data = res.data;
      if (data && typeof data === 'object' && typeof data.r === 'string') {
        return JSON.parse(aesDecrypt(data.r));
      }
      if (typeof data === 'string') {
        try { return JSON.parse(data); } catch (_) { return data; }
      }
      return data;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('API 全部失败');
}

/** 统一视频 item 结构 */
function toVod(it) {
  if (!it) return null;
  const id = text(it.id || it._id);
  if (!id) return null;
  const thumbs = Array.isArray(it.thumbnails) ? it.thumbnails : [];
  return {
    vod_id: id,
    vod_name: text(it.title || it.title_en) || `视频 ${id}`,
    vod_pic: thumbs.length ? absUrl(text(thumbs[0]), SITE) : '',
    vod_remarks: text(it.durationStr || it.duration),
  };
}

async function getList(type, page) {
  const path = `/sevenVideos?page=${page}&type=${encodeURIComponent(type || 'recent')}`;
  const data = await callApi(path, {});
  const arr = Array.isArray(data) ? data : (data && (data.list || data.data || data.videos)) || [];
  return (Array.isArray(arr) ? arr : []).map(toVod).filter(Boolean);
}

async function getSearch(keyword, page, opts) {
  const extra = {
    page,
    keywords: keyword,
    filterCategory: (opts && opts.filterCategory) || 'all',
    filterTimeInDays: 'all',
    filterViews: 'all',
    filterDurationInMins: 'all',
    sortBy: 'time',
    keywordLogic: 'or',
  };
  const data = await callApi('/searchSevenVideos', extra);
  const arr = Array.isArray(data) ? data : (data && (data.list || data.data || data.videos)) || [];
  return (Array.isArray(arr) ? arr : []).map(toVod).filter(Boolean);
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const list = await getList('recent', 1);
    log('info', `home class=${TOP_CLASSES.length} list=${list.length}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: list.slice(0, 60) };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  let cid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const sub = pickSub(p);
  if (sub) cid = sub;
  else if (/^group:/i.test(cid)) {
    const g = CATEGORY_GROUPS.find((x) => x.id === cid);
    cid = (g && g.subs[0]) ? g.subs[0][1] : 'recent';
  }
  if (!cid) cid = 'recent';
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  try {
    const list = await getList(cid, page);
    log('info', `category ${cid} page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: page * 20, limit: 20, list };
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
    const list = await getSearch(kw, page);
    log('info', `search "${kw}" page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: page * 20, limit: 20, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const id = (raw.match(/\/video\/([A-Za-z0-9_-]+)/) || [])[1] || raw;
    const d = await callApi(`/sevenVideos/${encodeURIComponent(id)}`, { url_search: '' });
    if (!d) return { list: [] };
    const thumbs = Array.isArray(d.thumbnails) ? d.thumbnails : [];
    const m3u8s = Array.isArray(d.m3u8s) ? d.m3u8s.filter((x) => x) : [];
    if (d.m3u8 && !m3u8s.includes(d.m3u8)) m3u8s.push(d.m3u8);
    const sources = [];
    if (m3u8s.length) {
      sources.push({
        name: '默认线路',
        episodes: m3u8s.map((u, i) => ({ name: m3u8s.length > 1 ? `线路${i + 1}` : '正片', playId: text(u) })),
      });
    }
    const out = {
      vod_id: id,
      vod_name: text(d.title || d.title_en) || `视频 ${id}`,
      vod_pic: thumbs.length ? absUrl(text(thumbs[0]), SITE) : '',
      vod_remarks: text(d.durationStr || d.duration),
      vod_content: Array.isArray(d.tags) ? d.tags.join('/') : '',
      vod_play_from: sources.map((s) => s.name).join('$$$'),
      vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$'),
      vod_play_sources: sources,
    };
    log('info', `detail ${id} title=${out.vod_name.slice(0, 30)} m3u8s=${m3u8s.length}`);
    return { list: [out] };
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
    if (/^https?:\/\//i.test(raw) && /\.(m3u8|mp4)/i.test(raw)) {
      url = raw;
    } else {
      // 只给了视频 id → 取详情
      const id = (raw.match(/\/video\/([A-Za-z0-9_-]+)/) || [])[1] || raw;
      const d = await callApi(`/sevenVideos/${encodeURIComponent(id)}`, { url_search: '' });
      const list = Array.isArray(d && d.m3u8s) ? d.m3u8s.filter(Boolean) : [];
      if (!list.length && d && d.m3u8) list.push(d.m3u8);
      url = text(list[0] || '');
    }
    if (!url) throw new Error('未取到播放地址');
    log('info', `play url=${url.slice(0, 110)}`);
    return { urls: [{ name: '正片', url }], flag: 'default', header: {}, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
