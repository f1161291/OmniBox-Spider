// @name 短剧聚合网关
// @author OmniBox
// @version 1.0.1
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/短剧/短剧聚合网关.js
// @description 基于 kid941005/hongguo-web 服务端的五源短剧聚合（红果/牛牛/七猫/西饭/星芽）。脚本代理 hongguo-web 的 HTTP API，服务端承担红果 CENC 解密/VVC-HEVC 转码、牛牛穿山甲签名等重活；home/category 五源下拉切换，search 走 /api/search?source=__all 五源并发聚合，detail/play 复用服务端取址。需先自建 hongguo-web 服务并配 HG_BASE 指向它。
// @dependencies

/**
 * 短剧聚合网关 —— hongguo-web HTTP API 的 OmniBox 前端
 *
 * 为什么用网关模式：
 *   hongguo-web 的核心价值在服务端——红果 CENC 分块解密、VVC/HEVC 转 H.264 HLS、
 *   牛牛穿山甲 AES-128-ECB + HMAC-SHA256 签名、七猫/西饭/星芽各自签名。这些在
 *   OmniBox 沙箱内无法复现（无 crypto 原生能力 / 无 ffmpeg / 无独立 worker）。
 *   本脚本把剧集浏览、聚合搜索、详情、播放全部代理到 hongguo-web，
 *   由它返回可直连的 /api/stream 或 /api/hls 地址。
 *
 * 环境变量：
 *   HG_BASE       hongguo-web 服务根地址，如 http://10.0.0.10:8787（必配，留空则用默认 LOCAL_BASE）
 *   HG_TOKEN      站点访问口令，配置了 TOKEN 的服务需带（可选）
 *   HG_TIMEOUT    单请求超时毫秒，默认 35000
 *   HG_SOURCES     下拉源列表，逗号分隔，默认 hongguo,niuniu,qimao,xifan,xingya
 *   HG_DEFAULT_SOURCE 默认源，默认 __all（聚合）
 *
 * 源下拉通过 home() 的 filters 暴露；category 的 filters.source 与 search 的 filters.source
 * 可切换单源；search 默认 __all 即为五源聚合。
 */

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) {
  OmniBox = { log(l, m) { try { process.stderr.write('[' + l + '] ' + m + '\n'); } catch (_) {} } };
}
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

// 日志双写：宿主面板只采集 OmniBox.log，stderr 只进本地终端。绝不写 stdout。
async function log(level, message) {
  const line = '[hgGw][' + level + '] ' + message;
  try { process.stderr.write(line + '\n'); } catch (_) {}
  if (OmniBox && typeof OmniBox.log === 'function') {
    try { Promise.resolve(OmniBox.log(level, line)).catch(function () {}); } catch (_) {}
  }
}

const LOCAL_BASE = 'http://127.0.0.1:8787';
function cfgBase() {
  let v = String(process.env.HG_BASE || '').trim();
  if (!v) v = LOCAL_BASE;
  // 自动补协议：用户常填成 192.168.0.103:666 而漏写 http://，new URL() 会报 Invalid URL
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = 'http://' + v;
  return v.replace(/\/+$/, '');
}
function cfgToken() { return String(process.env.HG_TOKEN || '').trim(); }
function cfgTimeout() {
  const n = parseInt(process.env.HG_TIMEOUT || '35000', 10);
  return Number.isFinite(n) && n > 0 ? n : 35000;
}

// 五个内置源。id 与 hongguo-web sources/builtin 及内置红果保持一致。
const ALL_SOURCES = [
  { id: 'hongguo', name: '红果' },
  { id: 'niuniu',  name: '牛牛' },
  { id: 'qimao',   name: '七猫' },
  { id: 'xifan',   name: '西饭' },
  { id: 'xingya',  name: '星芽' },
];
const AGG_ID = '__all';
const AGG_NAME = '🔎 全部源（聚合）';

function configuredSources() {
  const raw = String(process.env.HG_SOURCES || '').trim();
  if (!raw) return ALL_SOURCES.slice();
  const ids = raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  const picked = ids.map(function (id) {
    const hit = ALL_SOURCES.find(function (s) { return s.id === id; });
    return hit || { id: id, name: id };
  });
  return picked.length ? picked : ALL_SOURCES.slice();
}
function defaultSource() {
  const v = String(process.env.HG_DEFAULT_SOURCE || AGG_ID).trim() || AGG_ID;
  return v;
}
function isValidSource(id) {
  return id === AGG_ID || configuredSources().some(function (s) { return s.id === id; });
}
function sourceName(id) {
  if (id === AGG_ID) return AGG_NAME;
  const hit = ALL_SOURCES.find(function (s) { return s.id === id; });
  return hit ? hit.name : id;
}

// ---------------- 网络层 ----------------
async function api(path, query) {
  const base = cfgBase();
  const q = Object.assign({}, query || {});
  const token = cfgToken();
  if (token) q.at = token;
  const qs = Object.keys(q)
    .filter(function (k) { return q[k] !== undefined && q[k] !== null && q[k] !== ''; })
    .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(q[k]); })
    .join('&');
  const url = base + path + (qs ? ('?' + qs) : '');
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) OmniBox/1.0',
    'Accept': 'application/json, text/plain, */*'
  };
  await log('info', 'api GET ' + url.slice(0, 200));
  let res;
  try {
    res = await OmniBox.request(url, { method: 'GET', headers: headers });
  } catch (e) {
    await log('error', 'api 请求异常 ' + (e && e.message ? e.message : e));
    throw new Error('UPSTREAM_REQUEST_FAILED: ' + (e && e.message ? e.message : e));
  }
  const code = res && res.statusCode;
  const body = res && typeof res.body === 'string' ? res.body : '';
  if (code !== 200) {
    await log('error', 'api HTTP ' + code + ' ' + body.slice(0, 200));
    throw new Error('UPSTREAM_HTTP_' + code + ': ' + body.slice(0, 160));
  }
  let data;
  try { data = JSON.parse(body); }
  catch (_) { throw new Error('UPSTREAM_BAD_JSON: ' + body.slice(0, 160)); }
  if (data && data.error) {
    await log('warn', 'api 返回 error=' + data.error + ' code=' + (data.code || ''));
    const err = new Error('UPSTREAM_' + (data.code || data.error));
    err.code = data.code;
    throw err;
  }
  return data;
}

// 把 hongguo-web 的归一化 item（id/title/cover/remarks/source/sourceName）转成 OmniBox VodItem
function toVod(item, fallbackSource) {
  if (!item || typeof item !== 'object') return null;
  const id = String(item.id || item.vod_id || '').trim();
  if (!id) return null;
  const src = String(item.source || fallbackSource || AGG_ID);
  const name = String(item.title || item.vod_name || '').trim();
  // videoId 内嵌 source，detail/play 才能路由到正确后端源（分隔符 $$，base64 不含 $）
  const videoId = src + '$$' + id;
  return {
    vod_id: videoId,
    vod_name: name || ('短剧 ' + id),
    vod_pic: String(item.cover || item.vod_pic || ''),
    vod_remarks: String(item.remarks || item.badge || ''),
    vod_year: String(item.year || ''),
    vod_area: String(item.area || ''),
    vod_tag: String(item.tags || item.vod_tag || ''),
    vod_actor: String(item.actor || ''),
    vod_director: String(item.director || ''),
    vod_content: String(item.desc || item.description || ''),
    vod_source: src,
    vod_source_name: String(item.sourceName || sourceName(src))
  };
}

function splitVideoId(videoId) {
  const raw = String(videoId || '');
  const cut = raw.indexOf('$$');
  if (cut > 0) return { source: raw.slice(0, cut), id: raw.slice(cut + 2) };
  // 兼容旧链接：没带 source 就用默认源
  return { source: defaultSource(), id: raw };
}

function sourceFilterItems() {
  const arr = configuredSources().map(function (s) { return { name: s.name, value: s.id }; });
  arr.unshift({ name: AGG_NAME, value: AGG_ID });
  return arr;
}

// ---------------- home ----------------
async function home(params, context) {
  params = params || {};
  const src = isValidSource(params.source) ? params.source : defaultSource();
  await log('info', 'home source=' + src);
  const classList = [
    { type_id: 'hot', type_name: '热播推荐' },
    { type_id: 'all', type_name: '全源浏览' }
  ];
  const filters = {};
  for (const c of classList) {
    filters[c.type_id] = [{
      key: 'source', name: '选择源', init: src, value: sourceFilterItems()
    }];
  }
  try {
    let data;
    if (src === AGG_ID) {
      // 聚合首页：逐源取第一页按轮转交错（searchAll 只做搜索，首页没有聚合端点）
      data = await aggFirstPage(1);
    } else {
      data = await api('/api/home', { source: src, page: 1 });
    }
    const list = [];
    const seen = Object.create(null);
    const items = (data && data.items) || [];
    for (const it of items) {
      const vod = toVod(it, src);
      if (!vod || seen[vod.vod_id]) continue;
      seen[vod.vod_id] = 1;
      list.push(vod);
    }
    await log('info', 'home 返回 ' + list.length + ' 条');
    return { class: classList, list: list, filters: filters };
  } catch (e) {
    await log('error', 'home 失败 ' + (e && e.message ? e.message : e));
    return { class: classList, list: [], filters: filters };
  }
}

// 聚合首页/分类：五源并发取第一页，按源轮转交错，保留 source 标记
async function aggFirstPage(page) {
  const sources = configuredSources();
  const groups = await Promise.all(sources.map(async function (s) {
    try {
      const d = await api('/api/home', { source: s.id, page: page });
      return { source: s.id, items: (d && d.items) || [], hasMore: !!(d && d.hasMore) };
    } catch (e) {
      await log('warn', '聚合首页 源 ' + s.id + ' 失败 ' + (e && e.message ? e.message : e));
      return { source: s.id, items: [], hasMore: false };
    }
  }));
  const items = [];
  const longest = groups.reduce(function (m, g) { return Math.max(m, g.items.length); }, 0);
  for (let i = 0; i < longest; i++) {
    for (const g of groups) {
      if (g.items[i]) items.push(Object.assign({}, g.items[i], { source: g.items[i].source || g.source }));
    }
  }
  return { items: items, hasMore: groups.some(function (g) { return g.hasMore; }) };
}

// ---------------- category ----------------
async function category(params, context) {
  params = params || {};
  const page = Math.max(1, parseInt(params.page || '1', 10) || 1);
  const tid = String(params.categoryId || 'all');
  const flt = params.filters || {};
  let src = flt.source || params.source || defaultSource();
  if (!isValidSource(src)) src = defaultSource();
  await log('info', 'category source=' + src + ' tid=' + tid + ' page=' + page);

  try {
    let data;
    if (src === AGG_ID) {
      data = await aggFirstPage(page);
    } else {
      // 内置红果用 tid 作为分类 id；JS 源把 tid 传给源自身分类
      data = await api('/api/category', { source: src, tid: (tid === 'hot' ? '' : tid), page: page });
      if (!data || !data.items) data = await api('/api/home', { source: src, page: page });
    }
    const list = [];
    const seen = Object.create(null);
    for (const it of ((data && data.items) || [])) {
      const vod = toVod(it, src);
      if (!vod || seen[vod.vod_id]) continue;
      seen[vod.vod_id] = 1;
      list.push(vod);
    }
    const hasMore = !!(data && data.hasMore) || list.length >= 20;
    await log('info', 'category 返回 ' + list.length + ' 条 hasMore=' + hasMore);
    return {
      page: page,
      pagecount: hasMore ? page + 1 : page,
      total: 0,
      list: list,
      filters: { [tid]: [{ key: 'source', name: '选择源', init: src, value: sourceFilterItems() }] }
    };
  } catch (e) {
    await log('error', 'category 失败 ' + (e && e.message ? e.message : e));
    return { page: page, pagecount: page, total: 0, list: [] };
  }
}

// ---------------- search ----------------
async function search(params, context) {
  params = params || {};
  const keyword = String(params.keyword || params.wd || '').trim();
  const page = Math.max(1, parseInt(params.page || '1', 10) || 1);
  const flt = params.filters || {};
  let src = flt.source || params.source || defaultSource();
  if (!isValidSource(src)) src = AGG_ID;
  if (!keyword) return { page: page, pagecount: page, total: 0, list: [] };
  await log('info', 'search keyword=' + keyword + ' source=' + src + ' page=' + page);

  try {
    const query = { q: keyword, page: page, source: src === AGG_ID ? AGG_ID : src };
    const data = await api('/api/search', query);
    const list = [];
    const seen = Object.create(null);
    for (const it of ((data && data.items) || [])) {
      const vod = toVod(it, (data && data.aggregate) ? (it.source || src) : src);
      if (!vod || seen[vod.vod_id]) continue;
      seen[vod.vod_id] = 1;
      list.push(vod);
    }
    const hasMore = !!(data && data.hasMore);
    if (data && data.aggregate && Array.isArray(data.groups)) {
      const summary = data.groups.map(function (g) {
        return (g.name || g.source) + ':' + (g.count || 0) + (g.error ? '(失败)' : '');
      }).join(' ');
      await log('info', '聚合搜索各源 ' + summary);
    }
    await log('info', 'search 返回 ' + list.length + ' 条 hasMore=' + hasMore);
    return {
      page: page,
      pagecount: hasMore ? page + 1 : page,
      total: 0,
      list: list,
      filters: { 'search': [{ key: 'source', name: '选择源', init: src, value: sourceFilterItems() }] }
    };
  } catch (e) {
    await log('error', 'search 失败 ' + (e && e.message ? e.message : e));
    return { page: page, pagecount: page, total: 0, list: [] };
  }
}

// ---------------- detail ----------------
// playId 编码为 base64(JSON{source, epId, flag, epName})，play 阶段解出后调后端 /api/play
function encPlay(source, epId, flag, epName) {
  const json = JSON.stringify({ s: source, i: String(epId), f: String(flag || ''), n: String(epName || '') });
  try { return Buffer.from(json, 'utf8').toString('base64'); }
  catch (_) { return ''; }
}
function decPlay(raw) {
  try {
    const json = Buffer.from(String(raw || ''), 'base64').toString('utf8');
    return JSON.parse(json);
  } catch (_) { return {}; }
}

async function detail(params, context) {
  params = params || {};
  const parsed = splitVideoId(params.videoId || params.id);
  const src = parsed.source;
  const id = parsed.id;
  if (!id) { await log('warn', 'detail 缺少 videoId'); return { list: [] }; }
  await log('info', 'detail source=' + src + ' id=' + id);

  try {
    const data = await api('/api/detail', { source: src, id: id });
    if (!data) { await log('warn', 'detail 返回空'); return { list: [] }; }
    const lines = Array.isArray(data.lines) ? data.lines : [];
    const froms = [];
    const urls = [];
    const sources = [];
    for (const line of lines) {
      const flag = String(line.flag || 'flag');
      const name = String(line.name || line.flag || '线路');
      const eps = Array.isArray(line.episodes) ? line.episodes : [];
      if (!eps.length) continue;
      const items = eps.map(function (ep) {
        const epName = String(ep.name || '播放');
        return { name: epName, playId: encPlay(src, ep.id, flag, epName) };
      });
      froms.push(name);
      urls.push(items.map(function (x) { return x.playId; }).join('#'));
      sources.push({ name: name, episodes: items });
    }
    // 兜底：后端没给 lines 但有 episodes（老格式）
    if (!sources.length && Array.isArray(data.episodes) && data.episodes.length) {
      const items = data.episodes.map(function (ep, i) {
        const epName = String(ep.name || ('第' + (i + 1) + '集'));
        return { name: epName, playId: encPlay(src, ep.id, 'flag', epName) };
      });
      froms.push('默认');
      urls.push(items.map(function (x) { return x.playId; }).join('#'));
      sources.push({ name: '默认', episodes: items });
    }
    if (!sources.length) {
      await log('warn', 'detail 无线路无分集 id=' + id);
      return { list: [] };
    }
    const cover = String(data.cover || '');
    const vod = {
      vod_id: String(params.videoId),
      vod_name: String(data.title || '短剧'),
      vod_pic: cover,
      vod_content: String(data.desc || ''),
      vod_remarks: String(data.remarks || ''),
      vod_tag: Array.isArray(data.tags) ? data.tags.join('/') : String(data.tags || ''),
      vod_play_from: froms.join('$$$'),
      vod_play_url: urls.join('$$$'),
      vod_play_sources: sources
    };
    await log('info', 'detail ' + vod.vod_name + ' 线路=' + sources.length + ' 首线集数=' + sources[0].episodes.length);
    return { list: [vod] };
  } catch (e) {
    await log('error', 'detail 失败 ' + (e && e.message ? e.message : e));
    return { list: [] };
  }
}

// ---------------- play ----------------
async function play(params, context) {
  params = params || {};
  const meta = decPlay(params.playId || params.id);
  const src = meta.s || splitVideoId(params.id).source || defaultSource();
  const epId = String(meta.i || '').trim();
  const flag = String(meta.f || params.flag || '');
  await log('info', 'play source=' + src + ' epId=' + epId + ' flag=' + flag);
  if (!epId) {
    await log('error', 'play 缺少剧集 id');
    return { urls: [], flag: flag, parse: 0 };
  }
  try {
    const data = await api('/api/play', { source: src, flag: flag, id: epId });
    let url = String((data && data.url) || '');
    if (!url) {
      await log('error', 'play 后端未返回 url');
      return { urls: [], flag: flag, parse: 0 };
    }
    const type = String((data && data.type) || '');
    // 后端返回的是本站相对路径（/api/stream/... 或 /api/hls?u=... 或 /api/media?u=...），
    // 需拼成绝对地址；播放器才能访问。
    if (/^\//.test(url)) url = cfgBase() + url;
    const token = cfgToken();
    if (token && url.indexOf('at=') === -1) url += (url.indexOf('?') === -1 ? '?' : '&') + 'at=' + encodeURIComponent(token);
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      'Referer': cfgBase() + '/'
    };
    // 后端已解密/转码，返回的 stream/hls 都是可直连地址，parse=0。
    await log('info', 'play 成功 type=' + type + ' url=' + url.slice(0, 160));
    return {
      urls: [{ name: meta.n || '播放', url: url }],
      flag: flag || src,
      parse: 0,
      header: headers
    };
  } catch (e) {
    await log('error', 'play 失败 ' + (e && e.message ? e.message : e));
    return { urls: [], flag: flag, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
