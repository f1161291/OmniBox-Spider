// @name 91西瓜
// @author 宝宝巴士
// @description 91西瓜（同源站群：91xg.tv / www.xigua662.com；熊猫视频 xm66.tv → xiongmao17.com 同一套后端）：数据走 POST <API>/forward（WEB_GET_ALL / WEB_GET_INFO / WEB_GET_INFO_DETAIL）与 getDataInit；内置双 API 域名容灾（xmjk.kphm88.com、spiderscloudcn2.51111666.com，失败自动切换并记住可用线）；首页 4 大类 + 24 子分类（子分类筛选）、分类/搜索/详情/播放全支持；播放地址 = macVodLinkMap[vod_server_id].LINK_N + vod_url（AES-128 HLS，key/分片 CORS 全开，parse=0 直出）
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/91西瓜.js
// @dependencies -
//
// 环境变量（全部可选）：
//   XIGUA_API         追加 API 根（可逗号分隔多个，排在内置池最前）；默认内置：
//                     https://xmjk.kphm88.com, https://spiderscloudcn2.51111666.com
//   XIGUA_HOST        站点根片头（只用于 Referer/Origin），默认 https://www.xigua662.com
//   XIGUA_UA          自定义 User-Agent
//   XIGUA_TIMEOUT     单请求超时毫秒，默认 15000
//   XIGUA_PAGE_SIZE   每页条数，默认 20
//   XIGUA_DEBUG       1 打印 debug 日志
//   兼容旧熊猫配置：PANDA_API / PANDA_TIMEOUT / PANDA_DEBUG 同样生效
//
// 融合说明（2026-12-22）：91西瓜 与 熊猫视频 为同一后端（实测 getDataInit / WEB_GET_ALL 返回逐字节一致），
// 本脚本合并两者：双 API 根自动容灾 + 动态分类树（4 大类 + 24 子类）+ 子分类筛选 + HTTP 原生零依赖。
//
// 站点事实：
//   - POST <API>/forward  {command:"WEB_GET_ALL", languageType:"CN", content:""}
//       → data.resultList[25]（type_Mid=1 的是 传媒/视频/电影 三块，其余为图片/小说/博彩外链）
//   - POST <API>/forward  {command:"WEB_GET_INFO", pageNumber, RecordsPage, typeId, typeMid, ...}
//       → data.{count, pageAllNumber, t_Name, resultList[]}，typeId 可为大类(1/2/3)或叶子(6..29)
//   - POST <API>/forward  {command:"WEB_GET_INFO_DETAIL", type_Mid, id}
//       → data.result = {vod_name, vod_pic(相对), vod_url(相对 m3u8), vod_server_id, ...}
//   - POST <API>/getDataInit → data.macVodLinkMap[server_id] = {LINK_1..3, PIC_LINK_1..3}
//       播放地址 = LINK_N + vod_url；封面 = PIC_LINK_1 + vod_pic（detail 的 vod_pic 是相对路径）
//   - 播放链 m3u8 / key / ts 实测 CORS 全开（ACAO: *），ts 为相对路径 + AES-128（KEY 绝对）；
//     因此 play 不返回 header（避免宿主 proxy-play 30s 超时与相对分片解析问题）。

'use strict';

let OmniBox = {};
try { OmniBox = require('omnibox_sdk') || {}; } catch (_) {}
let runner;
try { runner = require('spider_runner'); } catch (_) { runner = { run() {} }; }
if (!runner || typeof runner.run !== 'function') runner = { run() {} };

const http = require('http');
const https = require('https');
const zlib = require('zlib');

const PREFIX = '[xg]';
const UA = String(process.env.XIGUA_UA || process.env.PANDA_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// 站点根（仅用于 Referer/Origin；接口本身不校验来源）
const SITE = String(process.env.XIGUA_HOST || 'https://www.xigua662.com').trim().replace(/\/+$/, '');
const TIMEOUT = Math.max(3000, Number(process.env.XIGUA_TIMEOUT || process.env.PANDA_TIMEOUT) || 15000);
const PAGE_SIZE = Math.max(1, Math.min(50, Number(process.env.XIGUA_PAGE_SIZE) || 20));
const DEBUG = String(process.env.XIGUA_DEBUG || process.env.PANDA_DEBUG || '') === '1';

/* ---------------- API 域名池（容灾） ---------------- */
function normBase(u) { return String(u || '').trim().replace(/\/+$/, ''); }
const API_BUILTIN = [
  'https://xmjk.kphm88.com',
  'https://spiderscloudcn2.51111666.com',
];
const API_POOL = (function () {
  const out = [];
  const envList = String(process.env.XIGUA_API || process.env.PANDA_API || '').split(',');
  for (const b of envList) { const v = normBase(b); if (v && out.indexOf(v) < 0) out.push(v); }
  for (const b of API_BUILTIN) { if (out.indexOf(b) < 0) out.push(b); }
  return out;
})();
let preferredBase = API_POOL[0];

/** 当前 API 顺序：首选（上次成功/上次尝试的下一个）在前，其余按池顺序。 */
function apiOrder() {
  const out = [preferredBase];
  for (const b of API_POOL) { if (b !== preferredBase) out.push(b); }
  return out;
}

/** 原生 https POST JSON（零依赖，自动解压，跟随 3 次重定向）。 */
function postJson(url, payload, redirectLeft) {
  const left = typeof redirectLeft === 'number' ? redirectLeft : 3;
  return new Promise(function (resolve, reject) {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error('bad url ' + url)); }
    const mod = u.protocol === 'https:' ? https : http;
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const opts = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length,
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'Origin': SITE,
        'Referer': SITE + '/',
      },
      timeout: TIMEOUT,
    };
    const req = mod.request(u, opts, function (res) {
      const status = Number(res.statusCode) || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (left <= 0) return reject(new Error('redirect loop ' + url));
        let next = res.headers.location;
        if (/^\//.test(next)) next = u.origin + next;
        return postJson(next, payload, left - 1).then(resolve, reject);
      }
      const chunks = [];
      let stream = res;
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      try {
        if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      } catch (_) { stream = res; }
      stream.on('data', function (c) { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)); });
      stream.on('end', function () {
        let text;
        try { text = Buffer.concat(chunks).toString('utf8'); } catch (e) { return reject(e); }
        resolve({ status: status, body: text });
      });
      stream.on('error', reject);
    });
    req.on('timeout', function () { req.destroy(new Error('timeout ' + TIMEOUT + 'ms')); });
    req.on('error', reject);
    req.end(body);
  });
}

async function callForward(base, payload) {
  const res = await postJson(base + '/forward', payload);
  if (res.status !== 200) throw new Error('forward HTTP ' + res.status);
  let json;
  try { json = JSON.parse(String(res.body || '')); }
  catch (_) { throw new Error('forward 非 JSON: ' + String(res.body || '').slice(0, 80)); }
  const code = String(json && json.errorCode != null ? json.errorCode : '');
  if (code && code !== '0') throw new Error('forward errorCode=' + code + ' ' + (json.message || ''));
  if (!json.data) throw new Error('forward 无 data');
  return json.data;
}

async function callInit(base) {
  const res = await postJson(base + '/getDataInit', {});
  if (res.status !== 200) throw new Error('getDataInit HTTP ' + res.status);
  let json;
  try { json = JSON.parse(String(res.body || '')); }
  catch (_) { throw new Error('getDataInit 非 JSON: ' + String(res.body || '').slice(0, 80)); }
  const code = String(json && json.errorCode != null ? json.errorCode : '');
  if (code && code !== '0') throw new Error('getDataInit errorCode=' + code + ' ' + (json.message || ''));
  if (!json.data) throw new Error('getDataInit 无 data');
  return json.data;
}

/** 统一 forward：按健康顺序逐个 API 试，成功即记住该 API，并把首选设为它。 */
async function forward(command, extra) {
  const payload = Object.assign({ command: command, languageType: 'CN', content: '' }, extra || {});
  let lastErr = null;
  const order = apiOrder();
  for (let i = 0; i < order.length; i++) {
    const base = order[i];
    try {
      const data = await callForward(base, payload);
      if (preferredBase !== base) log('info', 'API 首选切换 → ' + base);
      preferredBase = base;
      return data;
    } catch (e) {
      lastErr = e;
      log('warn', 'API ' + base + ' 失败: ' + e.message);
      if (preferredBase === base) preferredBase = order[(i + 1) % order.length];
    }
  }
  throw new Error(command + ' 全部 API 失败: ' + (lastErr ? lastErr.message : '未知'));
}

let INIT_CACHE = null;
let INIT_AT = 0;
const INIT_TTL = Math.max(60000, Number(process.env.XIGUA_INIT_TTL) || 1800000);

async function getInit(force) {
  const now = Date.now();
  if (!force && INIT_CACHE && now - INIT_AT < INIT_TTL) return INIT_CACHE;
  let lastErr = null;
  const order = apiOrder();
  for (let i = 0; i < order.length; i++) {
    const base = order[i];
    try {
      const data = await callInit(base);
      INIT_CACHE = data;
      INIT_AT = now;
      preferredBase = base;
      log('info', 'getDataInit OK 大类=' + ((data.menu0ListMap || []).length) + ' 线路=' + Object.keys(data.macVodLinkMap || {}).length + ' api=' + base);
      return data;
    } catch (e) {
      lastErr = e;
      log('warn', 'getDataInit ' + base + ' 失败: ' + e.message);
    }
  }
  if (INIT_CACHE) { log('warn', 'getDataInit 全失败，使用旧缓存'); return INIT_CACHE; }
  throw lastErr || new Error('getDataInit 全部 API 失败');
}

/* ---------------- 工具 ---------------- */
function log(level, msg) {
  const line = PREFIX + ' ' + msg;
  if (level === 'debug' && !DEBUG) return;
  try { process.stderr.write(line + '\n'); } catch (_) {}
  try {
    if (OmniBox && typeof OmniBox.log === 'function') {
      const p = OmniBox.log(level === 'debug' ? 'info' : level, line);
      if (p && typeof p.catch === 'function') p.catch(function () {});
    }
  } catch (_) {}
}

function text(v) {
  if (v == null) return '';
  return String(v).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
}

function absUrl(u) {
  const s = text(u);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^\/\//.test(s)) return 'https:' + s;
  return SITE + '/' + s.replace(/^\/+/, '');
}

/** 数据库占位图（如 "[db:图片]"）不是真实 URL，统一视为空。 */
function realPic(u) {
  const s = text(u);
  if (!s || /^\[db:/.test(s)) return '';
  return absUrl(s);
}

/* ---------------- 分类树 ---------------- */
// 兜底（getDataInit 拿不到时）：传媒/视频/电影 3 组 + 24 个子分类
const FALLBACK_GROUPS = [
  { id: '1', name: '传媒', subs: [['6', '91传媒'], ['7', '精东传媒'], ['8', '麻豆传媒'], ['9', '麻豆映画'], ['10', '麻豆猫爪'], ['11', '蜜桃传媒'], ['12', '天美传媒'], ['13', '星空传媒']] },
  { id: '2', name: '视频', subs: [['14', '偷拍自拍'], ['15', '日韩视频'], ['16', '欧美性爱'], ['17', '智能换脸'], ['18', '经典三级'], ['19', '网红主播'], ['20', '台湾辣妹'], ['21', 'onlyfans']] },
  { id: '3', name: '电影', subs: [['22', '中文字幕'], ['23', '经典素人'], ['24', '高清无码'], ['25', '美颜巨乳'], ['26', '丝袜制服'], ['27', 'SM系列'], ['28', '欧美系列'], ['29', 'H動畫']] },
];

/** 由 getDataInit.menu0ListMap 生成 class + filters；init 为空时用内置表兜底。 */
function buildTree(init) {
  const classes = [{ type_id: '0', type_name: '全部' }];
  const filters = {};
  const menu = Array.isArray(init && init.menu0ListMap) ? init.menu0ListMap : null;
  if (menu && menu.length) {
    for (const m of menu) {
      if (String(m.typeMid) !== '1') continue;
      const gid = String(m.typeId);
      const gname = text(m.typeName || '');
      if (!gname) continue;
      const subs = (Array.isArray(m.menu2List) ? m.menu2List : []).filter(function (s) {
        return s && String(s.typeMid2) === '1' && text(s.typeName2);
      });
      classes.push({ type_id: gid, type_name: gname });
      const value = [{ name: '全部', value: '' }];
      for (const s of subs) {
        const sid = String(s.typeId2);
        const snm = text(s.typeName2);
        classes.push({ type_id: sid, type_name: snm });
        value.push({ name: snm, value: sid + '|' + snm });
      }
      if (value.length > 1) filters[gid] = [{ key: 'sub', name: '子分类', init: '', value: value }];
    }
  }
  if (classes.length <= 1) {
    for (const g of FALLBACK_GROUPS) {
      classes.push({ type_id: g.id, type_name: g.name });
      const value = [{ name: '全部', value: '' }];
      for (const [sid, snm] of g.subs) {
        classes.push({ type_id: sid, type_name: snm });
        value.push({ name: snm, value: sid + '|' + snm });
      }
      filters[g.id] = [{ key: 'sub', name: '子分类', init: '', value: value }];
    }
  }
  return { classes: classes, filters: filters };
}

/** 从 filters/extend/ext 里取用户选中的子分类（值为 "typeId|名称"）。 */
function pickSubCategory(p) {
  p = p || {};
  for (const key of ['filters', 'extend', 'ext', 'filter']) {
    let v = p[key];
    if (!v) continue;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    if (!v || typeof v !== 'object') continue;
    const sub = v.sub != null ? v.sub : v['子分类'];
    const val = String(Array.isArray(sub) ? (sub[0] || '') : (sub || '')).trim();
    if (val) return val;
  }
  return '';
}

/* ---------------- 数据映射 ---------------- */
function mapVod(it) {
  if (!it || typeof it !== 'object') return null;
  // 图文/小说条目（art_*）不收，只收视频
  if (it.art_name != null || it.href === 'imageShow.html' || it.href === 'image.html') return null;
  const name = text(it.vod_name || it.art_name || '');
  const id = it.id != null ? String(it.id).trim() : '';
  if (!name || !id) return null;
  const mid = Number(it.type_Mid || 1) || 1;
  return {
    vod_id: mid + ':' + id,
    vod_name: name,
    vod_pic: realPic(it.vod_pic),
    vod_remarks: text(it.vod_class || '') || '视频',
    vod_tag: 'video',
    vod_content: '',
    type_id: it.typeId2 != null ? String(it.typeId2) : (it.type_id != null ? String(it.type_id) : String(mid)),
    type_name: text(it.t_Name || ''),
  };
}

function mapList(arr) {
  const out = [];
  for (const it of (arr || [])) {
    const v = mapVod(it);
    if (v) out.push(v);
  }
  return out;
}

/* ---------------- home ---------------- */
async function home() {
  let tree = null;
  try {
    tree = buildTree(await getInit(false));
  } catch (e) {
    log('warn', 'home getInit 失败，使用内置分类: ' + e.message);
    tree = buildTree(null);
  }
  let list = [];
  try {
    const data = await forward('WEB_GET_ALL');
    const boards = Array.isArray(data.resultList) ? data.resultList : [];
    const seen = new Set();
    for (const b of boards) {
      const mid = b.type_Mid != null ? b.type_Mid : (b.t_type === 'M_VOIDE' ? 1 : 2);
      if (String(mid) !== '1') continue;
      for (const it of (Array.isArray(b.t_list) ? b.t_list : [])) {
        const v = mapVod(it);
        if (v && !seen.has(v.vod_id)) { seen.add(v.vod_id); list.push(v); }
      }
    }
    log('info', 'home 栏目=' + boards.length + ' 条目=' + list.length + ' 分类=' + tree.classes.length);
  } catch (e) {
    log('error', 'home WEB_GET_ALL 失败: ' + e.message);
  }
  return { class: tree.classes, filters: tree.filters, list: list.slice(0, 60) };
}

/* ---------------- category ---------------- */
async function category(params) {
  const p = params || {};
  const rawId = String(p.categoryId || p.type_id || p.typeId || p.tid || p.id || '').trim();
  const subVal = pickSubCategory(p);
  const page = Math.max(1, Number(p.page || p.pg || 1) || 1);

  let typeId = rawId;
  let kind = '';
  if (subVal) {
    const parts = String(subVal).split('|');
    typeId = String(parts[0] || '').trim();
    kind = String(parts[1] || '').trim();
  }
  // "全部" 或不指定 → 首页
  if (!typeId || typeId === '0' || typeId === 'all') {
    const h = await home();
    return { page: 1, pagecount: 1, limit: PAGE_SIZE, total: (h.list || []).length, list: h.list || [] };
  }
  try {
    log('info', 'category typeId=' + typeId + '(' + (kind || '-') + ') page=' + page);
    const data = await forward('WEB_GET_INFO', {
      pageNumber: page,
      RecordsPage: PAGE_SIZE,
      typeId: Number(typeId) || typeId,
      typeMid: 1,
    });
    const list = mapList(data.resultList);
    const total = Number(data.count || 0) || 0;
    const pageAll = Number(data.pageAllNumber || 0) || 0;
    const pagecount = pageAll > 0 ? pageAll : (list.length >= PAGE_SIZE ? page + 1 : page);
    log('info', 'category id=' + typeId + ' ' + (data.t_Name || '') + ' page=' + page + '/' + pagecount + ' total=' + total + ' list=' + list.length);
    return { page: page, pagecount: pagecount, total: total, limit: PAGE_SIZE, list: list };
  } catch (e) {
    log('error', 'category id=' + typeId + ' page=' + page + ': ' + e.message);
    return { page: page, pagecount: 1, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

/* ---------------- search ---------------- */
async function search(params) {
  const p = params || {};
  const kw = text(p.keyword || p.wd || p.kw || p.searchKey || '');
  const page = Math.max(1, Number(p.page || p.pg || 1) || 1);
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  try {
    log('info', 'search "' + kw + '" page=' + page);
    const data = await forward('WEB_GET_INFO', {
      pageNumber: page,
      RecordsPage: PAGE_SIZE,
      typeId: 0,
      typeMid: 1,
      content: kw,
      type: 1,
    });
    const list = mapList(data.resultList);
    const total = Number(data.count || 0) || 0;
    const pageAll = Number(data.pageAllNumber || 0) || 0;
    const pagecount = pageAll > 0 ? pageAll : (list.length >= PAGE_SIZE ? page + 1 : page);
    log('info', 'search "' + kw + '" page=' + page + '/' + pagecount + ' total=' + total + ' list=' + list.length);
    return { page: page, pagecount: pagecount, total: total, limit: PAGE_SIZE, list: list };
  } catch (e) {
    log('error', 'search "' + kw + '": ' + e.message);
    return { page: page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

/* ---------------- detail ---------------- */
/** 解析 videoId：`mid:id`（列表 vod_id）/ `id_pd_mid_line`（playId）/ 纯数字 id。 */
function parseVideoRef(raw) {
  const s = String(raw || '').trim();
  let m = s.match(/^(\d+):(\d+)$/);
  if (m) return { tm: m[1], id: m[2] };
  m = s.match(/^(\d+)_pd_(\d+)(?:_(\d+))?$/);
  if (m) return { tm: m[2], id: m[1], line: m[3] ? Number(m[3]) : 0 };
  m = s.match(/^(\d+)$/);
  if (m) return { tm: '1', id: m[1] };
  return null;
}

async function detail(params, context) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.video_id || p.vodId || p.id || '').trim();
  const ref = parseVideoRef(raw);
  if (!ref) { log('warn', 'detail 非法 id: ' + raw); return { list: [] }; }
  try {
    log('info', 'detail id=' + ref.id + ' typeMid=' + ref.tm);
    const data = await forward('WEB_GET_INFO_DETAIL', { type_Mid: ref.tm, id: Number(ref.id) });
    const r = data.result || {};
    if (!r || !r.vod_name) { log('warn', 'detail 无 result id=' + ref.id); return { list: [] }; }

    let init = null;
    try { init = await getInit(false); } catch (e) { log('warn', 'detail getInit 失败: ' + e.message); }
    const linkMap = (init && init.macVodLinkMap) || {};
    const srv = linkMap[String(r.vod_server_id != null ? r.vod_server_id : '')] || {};

    // 封面：detail 的 vod_pic 是相对路径，要拼该 server 的 PIC_LINK_1/2/3
    const picPath = text(r.vod_pic);
    let pic = '';
    if (picPath) {
      if (/^https?:\/\//i.test(picPath)) {
        pic = picPath;
      } else {
        const pb = String(srv.PIC_LINK_1 || srv.PIC_LINK_2 || srv.PIC_LINK_3 || '').replace(/\/+$/, '') || SITE;
        pic = pb + (picPath.charAt(0) === '/' ? picPath : '/' + picPath);
      }
    }

    const vodUrl = text(r.vod_url);
    // 线路前缀去重（LINK_2 与 LINK_3 常相同）
    const lines = [];
    if (vodUrl) {
      for (const key of ['LINK_1', 'LINK_2', 'LINK_3']) {
        const base = String(srv[key] || '').replace(/\/+$/, '');
        if (!base) continue;
        if (lines.some(function (l) { return l.base === base; })) continue;
        lines.push({ k: key.slice(5), base: base });
      }
    }
    const playSources = [];
    const fromArr = [];
    const urlArr = [];
    if (vodUrl) {
      lines.forEach(function (ln, i) {
        const lineName = '线路' + (i + 1);
        const playId = ref.id + '_pd_' + ref.tm + '_' + ln.k;
        playSources.push({ name: lineName, episodes: [{ name: '正片', playId: playId }] });
        fromArr.push(lineName);
        urlArr.push('正片$' + playId);
      });
      if (!playSources.length) {
        const playId = ref.id + '_pd_' + ref.tm + '_1';
        playSources.push({ name: '默认', episodes: [{ name: '正片', playId: playId }] });
        fromArr.push('默认');
        urlArr.push('正片$' + playId);
      }
      if (!lines.length) log('warn', 'detail id=' + ref.id + ' server=' + r.vod_server_id + ' 无可用 LINK 前缀');
    }

    const vod = {
      vod_id: ref.tm + ':' + ref.id,
      vod_name: text(r.vod_name) || '未命名',
      vod_pic: pic,
      vod_content: text(r.vod_class || ''),
      vod_remarks: text(r.typeName || '') || '视频',
      vod_year: text(r.vod_time_add || '').slice(0, 4),
      type_name: text(r.typeName || ''),
      vod_play_from: fromArr.join('$$$'),
      vod_play_url: urlArr.join('$$$'),
      vod_play_sources: playSources,
    };
    log('info', 'detail id=' + ref.id + ' ' + String(vod.vod_name).slice(0, 24) + ' sid=' + r.vod_server_id + ' 线路=' + playSources.length);
    return { list: [vod] };
  } catch (e) {
    log('error', 'detail id=' + ref.id + ': ' + e.message);
    return { list: [] };
  }
}

/* ---------------- play ---------------- */
async function play(params, context) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.url || p.vod_id || p.videoId || p.id || '').trim();
  const fail = function (msg) {
    log('error', 'play ' + msg);
    return { urls: [], flag: '', parse: 0, danmaku: '' };
  };

  // 兼容旧版 91西瓜 playId：xg:<完整URL>
  let direct = raw;
  if (direct.indexOf('xg:') === 0) direct = direct.slice(3);
  if (/^https?:\/\/.+/i.test(direct) && !/_pd_/.test(direct)) {
    log('info', 'play 直链 ' + direct.slice(0, 120));
    return { urls: [{ name: '播放', url: direct }], flag: '默认', parse: 0, danmaku: '' };
  }

  const ref = parseVideoRef(raw);
  if (!ref) return fail('非法 playId: ' + raw);
  let line = ref.line || Number(p.line || p.xl || 0) || 0;
  if (!line) {
    const m = String(p.flag || p.playFrom || p.play_from || '').match(/(\d+)/);
    line = m ? Math.max(1, Number(m[1]) || 1) : 1;
  }

  try {
    log('info', 'play id=' + ref.id + ' typeMid=' + ref.tm + ' line=' + line);
    const data = await forward('WEB_GET_INFO_DETAIL', { type_Mid: ref.tm, id: Number(ref.id) });
    const r = data.result || {};
    const vodUrl = text(r.vod_url);
    if (!vodUrl) return fail('无 vod_url id=' + ref.id);
    let init = null;
    try { init = await getInit(false); } catch (e) { log('warn', 'play getInit 失败: ' + e.message); }
    const linkMap = (init && init.macVodLinkMap) || {};
    const srv = linkMap[String(r.vod_server_id != null ? r.vod_server_id : '')] || {};
    let base = String(srv['LINK_' + line] || '').replace(/\/+$/, '');
    if (!base) {
      for (const k of ['LINK_1', 'LINK_2', 'LINK_3']) {
        const b = String(srv[k] || '').replace(/\/+$/, '');
        if (b) { base = b; log('info', 'play 线路' + line + ' 无映射，回退 ' + k); break; }
      }
    }
    if (!base) return fail('server=' + r.vod_server_id + ' 无可用线路前缀');
    const url = base + (vodUrl.charAt(0) === '/' ? vodUrl : '/' + vodUrl);
    log('info', 'play OK ' + url.slice(0, 140));
    // 不返回 header：m3u8/key/ts 实测 ACAO:*，直连可避开宿主 proxy-play 30s 超时与相对分片解析问题
    return { urls: [{ name: '线路' + line, url: url }], flag: '线路' + line, parse: 0, danmaku: '' };
  } catch (e) {
    return fail('失败: ' + e.message);
  }
}

module.exports = { home: home, category: category, detail: detail, search: search, play: play };

try { runner.run(module.exports); } catch (_) {}
