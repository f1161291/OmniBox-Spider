// @name 红果聚合
// @author 宝宝巴士
// @description 红果短剧聚合源（适配 open-apex-drama 项目）：数据内核为 openhongguo SDK（Go/WASM，与 ApexDrama 客户端同源），匿名设备免登录；首页多频道+榜单+上新、分类(筛选/榜单/上新/频道)、搜索、详情(分集/多季)、播放(m3u8/mp4直链)；播放受红果服务端匿名额度限制，受限时回退嗅探。
// @version 1.0.6
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/短剧/红果聚合.js
// @dependencies openhongguo

/**
 * ============ 红果聚合（open-apex-drama 适配）============
 *
 * 数据源：openhongguo SDK（红果短剧非官方 SDK，Go 编译 WASM，Node ESM 绑定）。
 * 本脚本把 ApexDrama 客户端的数据能力映射为 OmniBox 五方法：
 *   home     推荐/真人剧/漫剧/电影 频道流 + 榜单 + 上新
 *   category 频道发现 / 短剧筛选 / 榜单 / 上新日历 / 分类落地
 *   search   剧名搜索（支持真人剧/漫剧/AI剧/影视剧筛选）
 *   detail   剧集详情 + 完整分集 + 多季
 *   play     分集播放地址（resolvePlayback）
 *
 * 【SDK 依赖】
 *   需要 node_modules/openhongguo（已随仓库提供）。脚本用动态 import 加载 ESM+WASM。
 *   若宿主环境缺失，会尝试从脚本目录/仓库 node_modules 加载，并给出明确日志。
 *
 * 【环境变量】
 *   HGJU_OHG_CONFIG_DIR  匿名设备档案目录（SDK 默认 用户配置目录/openhongguo）
 *   HGJU_SIGNER_URL     openhongguo 签名服务地址（如 https://sign.sxuan.top），用于播放取直链
 *   HGJU_SIGNER_TOKEN   签名服务 token（服务端要求时填）
 *   HGJU_UA              自定义 UA（透传给 SDK 的场景很少，主要留作诊断）
 *   HGJU_PAGE_SIZE       每页条数（默认 30）
 *   HGJU_PLAY_FALLBACK   播放受限时回退策略：sniff(默认) | none
 *   HGJU_NO_AUTOINSTALL  设为 1 关闭依赖自动安装（默认缺失时会尝试 npm install openhongguo）
 */

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) { OmniBox = { log(l, m) { try { console.error(`[${l}] ${m}`); } catch (_) {} } }; }
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

const PREFIX = '[hgju]';
const PAGE_SIZE = Math.max(1, Math.min(60, Number(process.env.HGJU_PAGE_SIZE || 30) || 30));
const PLAY_FALLBACK = String(process.env.HGJU_PLAY_FALLBACK || 'sniff').toLowerCase();

// 频道（discover channel 合法值见 openhongguo/protocol/channel.go）
const CHANNELS = [
  { id: 'recommend', name: '推荐', channel: '' },
  { id: 'human', name: '真人剧', channel: '真人剧' },
  { id: 'comic', name: '漫剧', channel: '漫剧' },
  { id: 'movie', name: '电影', channel: '电影' },
];
// 短剧筛选体裁（shortFilter genre）
const GENRES = [
  { id: 'short_play', name: '真人剧' },
  { id: 'comic_series', name: '漫剧' },
  { id: 'ai_series', name: 'AI剧' },
];
// 榜单内容分类（shortRank content）与常见榜（board）
const RANK_CONTENTS = [
  { id: 'all', name: '全部榜单' },
  { id: 'human', name: '真人剧榜' },
  { id: 'comic_series_rank', name: '漫剧榜' },
  { id: 'ai_playlet', name: 'AI剧榜' },
  { id: 'series_album', name: '系列剧榜' },
];

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) {
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
  try { process.stderr.write(`[${level}] ${PREFIX} ${msg}\n`); } catch (_) {}
}
function text(v, d = '') { return v == null ? d : String(v).trim() || d; }

// 进程内缓存 + 请求超时（home/detail 重、SDK 每次调用重新加载很慢）
const CACHE_TTL = Math.max(0, Number(process.env.HGJU_CACHE_TTL || 600) || 600) * 1000;
const REQ_TIMEOUT = Math.max(3000, Number(process.env.HGJU_REQ_TIMEOUT || 12000) || 12000);
const _cache = new Map();
function cacheGet(key) { const h = _cache.get(key); if (!h) return null; if (Date.now() > h.exp) { _cache.delete(key); return null; } return h.value; }
function cacheSet(key, value) { if (!CACHE_TTL) return; _cache.set(key, { value, exp: Date.now() + CACHE_TTL }); if (_cache.size > 200) _cache.delete(_cache.keys().next().value); }
function withTimeout(promise, ms, label) { return Promise.race([promise, new Promise((_, rj) => setTimeout(() => rj(new Error(`${label} 超时 ${ms}ms`)), ms))]); }

/* ---------------- SDK 加载（ESM/WASM 单例） ---------------- */
let _sdkPromise = null;
async function getSDK() {
  if (_sdkPromise) return _sdkPromise;
  _sdkPromise = (async () => {
    if (process.env.HGJU_OHG_CONFIG_DIR) {
      try { process.env.OHG_CONFIG_DIR = process.env.HGJU_OHG_CONFIG_DIR; } catch (_) {}
    }
    let mod = null;
    let lastErr = null;
    // 1) 直接 import（包在 node_modules 搜索路径里）
    try { mod = await import('openhongguo'); } catch (e) { lastErr = e; }
    // 2) 从脚本目录 / 仓库 node_modules 显式 import
    if (!mod && typeof __dirname !== 'undefined') {
      const { pathToFileURL } = require('url');
      const path = require('path');
      const candidates = [
        path.join(__dirname, 'node_modules', 'openhongguo', 'index.js'),
        path.join(__dirname, '..', 'node_modules', 'openhongguo', 'index.js'),
      ];
      for (const c of candidates) {
        try { mod = await import(pathToFileURL(c).href); break; } catch (e) { lastErr = e; }
      }
    }
    // 3) 依赖自举：缺失时尝试 npm install 到脚本目录
    if (!mod && process.env.HGJU_NO_AUTOINSTALL !== '1' && typeof __dirname !== 'undefined') {
      try {
        const { execFileSync } = require('child_process');
        const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        log('info', 'openhongguo 未安装，尝试自动安装（可能需要数秒）…');
        execFileSync(npm, ['install', 'openhongguo@0.4.1', '--no-save', '--no-audit', '--no-fund'], {
          cwd: __dirname, timeout: 120000, stdio: 'ignore',
        });
        const { pathToFileURL } = require('url');
        const path = require('path');
        const inst = path.join(__dirname, 'node_modules', 'openhongguo', 'index.js');
        mod = await import(pathToFileURL(inst).href);
        log('info', 'openhongguo 自动安装完成');
      } catch (e) { lastErr = e; log('error', `openhongguo 自动安装失败: ${e.message}`); }
    }
    if (!mod || typeof mod.createClient !== 'function') {
      throw new Error(`openhongguo SDK 加载失败（请确认 node_modules/openhongguo 已安装）: ${lastErr && lastErr.message}`);
    }
    const clientOpts = {};
    const signerUrl = String(process.env.HGJU_SIGNER_URL || '').trim();
    if (signerUrl) {
      clientOpts.signerUrl = signerUrl;
      const token = String(process.env.HGJU_SIGNER_TOKEN || '').trim();
      if (token) clientOpts.signerToken = token;
      log('info', `已启用签名服务: ${signerUrl}`);
    }
    const client = await mod.createClient(clientOpts);
    log('info', 'openhongguo SDK 已加载，匿名设备就绪');
    return { mod, client };
  })().catch((e) => { _sdkPromise = null; throw e; });
  return _sdkPromise;
}

/* ---------------- 字段映射 ---------------- */
// 红果封面是带签名的 .heic（image/heic），宿主浏览器不支持 HEIC 会白屏；
// 改用同一 novel-pic ID 的公开 byteimg .image 端点（image/jpeg，实测 p6 200）。
function normalizeCover(raw) {
  const url = text(raw);
  if (!url || !/fqnovelpic\.com/i.test(url) || !/\.heic(?:[?#]|$)/i.test(url)) return url;
  const m = url.match(/\/novel-pic\/([^~?/]+)~/);
  return m && m[1] ? `https://p6-novel.byteimg.com/novel-pic/${m[1]}~tplv-shrink:640:0.image` : url;
}
function coverOf(s) {
  return normalizeCover(s && (s.cover_url || s.cover));
}
function idOf(s) {
  return text(s && (s.id || s.series_id || (s.series && s.series.id)));
}
function vodFromSeries(s) {
  return {
    vod_id: idOf(s),
    vod_name: text(s && s.title, '未命名'),
    vod_pic: coverOf(s),
    vod_content: text(s && s.description),
    vod_actor: text(s && s.author),
    vod_remarks: text(s && s.right_text) || (s && s.episode_count ? `共${s.episode_count}集` : ''),
    vod_year: s && s.created_at ? String(s.created_at).slice(0, 4) : '',
    type_name: text(s && s.category),
  };
}
function seriesPageResult(page, pageNo) {
  const items = Array.isArray(page && page.items) ? page.items : [];
  const list = items.map(vodFromSeries).filter((x) => x.vod_id);
  return {
    page: pageNo,
    pagecount: pageNo + (page && page.has_more ? 1 : 0),
    total: page && typeof page.total === 'number' ? page.total : list.length,
    limit: PAGE_SIZE,
    list,
    _cursor: page && (page.cursor || page.next_cursor) || '',
  };
}

/* ---------------- 五方法 ---------------- */

async function home(params, context) {
  const p = params || {};
  const ck = 'home:recommend';
  const cached = cacheGet(ck);
  if (cached) { log('info', `home 命中缓存 list=${cached.list.length}`); return cached; }
  try {
    const { client } = await getSDK();
    const list = [];
    // 只拉推荐频道 1 次：实测红果匿名设备对并发/多次 discover 会返回空或叠加到 20~37 秒超时，
    // 其余频道作为分类入口由 category 按需加载；结果缓存 10 分钟。
    try {
      const feed = await withTimeout(client.discover({ channel: '' }), REQ_TIMEOUT, 'home discover');
      for (const s of (feed.items || [])) list.push(vodFromSeries(s));
    } catch (e) { log('error', `home discover: ${e.message}`); }
    // filters 必须按 class 的 type_id 索引，否则宿主筛选按钮渲染异常。
    const filters = {};
    filters.filter = [{
      key: 'genre', name: '体裁', init: 'short_play',
      value: GENRES.map((g) => ({ name: g.name, value: g.id })),
    }];
    for (const g of RANK_CONTENTS) {
      filters[`rank_${g.id}`] = [{
        key: 'content', name: '榜单分类', init: g.id,
        value: RANK_CONTENTS.map((x) => ({ name: x.name, value: x.id })),
      }];
    }
    filters.newrelease = [{
      key: 'date', name: '日期', init: '', value: [{ name: '今天', value: '' }],
    }];
    log('info', `home list=${list.length}`);
    const result = {
      class: [
        ...CHANNELS.map((c) => ({ type_id: `ch_${c.id}`, type_name: c.name })),
        { type_id: 'filter', type_name: '短剧筛选' },
        ...RANK_CONTENTS.map((g) => ({ type_id: `rank_${g.id}`, type_name: g.name })),
        { type_id: 'newrelease', type_name: '上新日历' },
      ],
      filters,
      page: 1, pagecount: 1, total: list.length, limit: PAGE_SIZE, list,
    };
    if (list.length) cacheSet(ck, result);
    return result;
  } catch (e) {
    log('error', `home 失败: ${e.message}`);
    return { class: [], filters: {}, page: 1, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

async function category(params, context) {
  const p = params || {};
  const tid = text(p.categoryId || p.type_id || p.tid || p.id, 'ch_recommend');
  const page = Math.max(1, Number(p.page || 1) || 1);
  const ext = (p.filters || p.extend || p.ext || p.filter || {}) || {};
  try {
    const { client } = await getSDK();
    let result;

    if (tid.startsWith('ch_')) {
      // 频道发现：cursor 翻页（SDK 的 discover 用游标，page>1 时尽力取一页）
      const ch = CHANNELS.find((c) => c.id === tid.slice(3));
      const feed = await client.discover({ channel: ch ? ch.channel : '' });
      result = seriesPageResult(feed, page);

    } else if (tid === 'filter') {
      // 短剧筛选：genre + 维度选择
      const genre = text(ext.genre) || 'short_play';
      const selections = {};
      if (ext && typeof ext === 'object') {
        for (const [k, v] of Object.entries(ext)) {
          if (!v || v === '全部') continue;
          selections[k] = Array.isArray(v) ? v : [String(v)];
        }
      }
      // 体裁固定放进 genre 维度
      selections.genre = [genre];
      const feed = await client.shortFilter({ selections });
      result = seriesPageResult({ items: feed.items, has_more: feed.has_more, cursor: feed.cursor }, page);
      // 动态筛选面板（同 genre）
      try {
        const panel = await client.shortFilterPanel(genre);
        result.filters = buildPanelFilters(panel, genre);
      } catch (_) {}

    } else if (tid.startsWith('rank_')) {
      // 榜单：content + board
      const content = tid.slice(5) || 'all';
      const board = text(ext.board);
      const feed = await client.shortRank({ content, board: board || undefined });
      // ShortRanking 的条目在顶层 items（contents[].boards[] 只给 board 元信息）。
      result = seriesPageResult({ items: feed.items, has_more: feed.has_more, cursor: feed.cursor }, page);
      // 榜单项带 rank 角标
      for (const it of result.list) {
        const src = (feed.items || []).find((x) => idOf(x) === it.vod_id);
        if (src && src.rank) it.vod_remarks = `第${src.rank}名`;
      }
      const boards = [];
      for (const c of (feed.contents || [])) for (const b of (c.boards || [])) {
        if (!boards.find((x) => x.value === b.id)) boards.push({ name: b.name, value: b.id });
      }
      result.filters = {
        content: [{
          key: 'content', name: '榜单分类', init: content,
          value: RANK_CONTENTS.map((g) => ({ name: g.name, value: `rank_${g.id}` })),
        }],
        board: [{ key: 'board', name: '具体榜单', init: board || '', value: [{ name: '默认', value: '' }, ...boards] }],
      };

    } else if (tid === 'newrelease') {
      const date = text(ext.date || p.date);
      const feed = await client.newReleases({ date: date || undefined });
      result = seriesPageResult({ items: feed.items, has_more: feed.has_more, cursor: feed.cursor }, page);
      result.filters = {
        date: [{
          key: 'date', name: '日期', init: feed.date || '',
          value: (feed.dates || []).map((d) => ({ name: d, value: d })),
        }],
      };

    } else {
      // 兜底当频道
      const feed = await client.discover({ channel: '' });
      result = seriesPageResult(feed, page);
    }

    log('info', `category ${tid} page=${page} list=${result.list.length}`);
    return result;
  } catch (e) {
    log('error', `category ${tid} 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

function buildPanelFilters(panel, genre) {
  const filters = {};
  if (!Array.isArray(panel)) return filters;
  for (const row of panel) {
    if (row.key === 'genre') continue; // 体裁由 type_id 决定
    filters[row.key] = [{
      key: row.key, name: row.name || row.key, init: '',
      value: [{ name: '全部', value: '' }, ...(row.options || []).map((o) => ({ name: o.name, value: o.value }))],
    }];
  }
  return filters;
}

function collectRankItems(ranking, boardId) {
  const out = [];
  const seen = new Set();
  const contents = (ranking && ranking.contents) || [];
  for (const c of contents) {
    for (const b of (c.boards || [])) {
      if (boardId && b.id !== boardId) continue;
      for (const s of (b.items || [])) {
        const id = text(s && (s.id || (s.series && s.series.id)));
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(s.series ? s.series : s);
      }
    }
  }
  return out;
}

async function search(params, context) {
  const p = params || {};
  const kw = text(p.keyword || p.wd || p.q || p.kw);
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const { client } = await getSDK();
    const ext = (p.filters || p.extend || p.ext || {}) || {};
    const filters = [];
    const g = text(ext.genre);
    if (g) filters.push(g);
    const opts = { filters };
    const feed = await client.search(kw, opts);
    const result = seriesPageResult(feed, page);
    log('info', `search "${kw}" list=${result.list.length}`);
    return result;
  } catch (e) {
    log('error', `search "${kw}" 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params, context) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const sid = text(p.videoId || p.vod_id || p.id);
  if (!sid) return { list: [] };
  const dck = 'detail:' + sid;
  const dcached = cacheGet(dck);
  if (dcached) { log('info', `detail ${sid} 命中缓存`); return dcached; }
  try {
    const { client } = await getSDK();
    let series = null;
    try { series = await client.getSeries(sid); } catch (e) { log('error', `getSeries ${sid}: ${e.message}`); }
    let eps = [];
    try {
      const page = await client.listEpisodes(sid);
      eps = Array.isArray(page.items) ? page.items : [];
    } catch (e) { log('error', `listEpisodes ${sid}: ${e.message}`); }
    if (!series && !eps.length) return { list: [] };

    const base = series || {};
    const episodes = eps.map((e) => ({
      name: text(e.title) || `第${e.number}集`,
      playId: `${sid}::${e.id}`,
    }));
    const sources = episodes.length ? [{ name: '红果', episodes }] : [];
    const vod = vodFromSeries(base);
    vod.vod_id = sid;
    if (!vod.vod_name) vod.vod_name = `短剧 ${sid}`;
    if (!vod.vod_content) vod.vod_content = text(base.description);
    vod.vod_remarks = text(base.right_text) || (eps.length ? `共${eps.length}集` : vod.vod_remarks);
    vod.vod_play_from = sources.map((s) => s.name).join('$$$');
    vod.vod_play_url = sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$');
    vod.vod_play_sources = sources;
    log('info', `detail ${sid} title="${vod.vod_name.slice(0, 30)}" episodes=${episodes.length}`);
    const dresult = { list: [vod] };
    if (episodes.length) cacheSet(dck, dresult);
    return dresult;
  } catch (e) {
    log('error', `detail ${sid} 失败: ${e.message}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = text(p.playId || p.id || p.url || p.vod_id);
  if (!raw) return { urls: [], flag: '默认', header: {}, parse: 1, danmaku: '' };
  // 已是直链
  if (/^https?:\/\//i.test(raw) || /^magnet:/i.test(raw)) {
    return { url: raw, urls: [{ name: '正片', url: raw }], flag: '默认', header: {}, parse: 0, danmaku: '' };
  }
  try {
    const { client } = await getSDK();
    const parts = raw.split('::');
    const episodeId = parts.length === 2 ? parts[1] : raw;
    let pb = null;
    try { pb = await client.resolvePlayback(episodeId); } catch (e) { log('error', `resolvePlayback ${episodeId}: ${e.message}`); }
    const streams = (pb && pb.playback && pb.playback.streams) || [];
    const urls = [];
    for (const s of streams) {
      if (s && s.url) urls.push({ name: s.definition || s.quality || '正片', url: s.url, hls: !!s.hls });
    }
    if (urls.length) {
      const first = urls[0];
      log('info', `play ${episodeId} streams=${urls.length} first=${first.url.slice(0, 80)}`);
      return {
        url: first.url,
        urls: urls.map((u) => ({ name: u.name, url: u.url })),
        flag: '默认',
        header: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://novel.snssdk.com/' },
        parse: 0,
        danmaku: '',
      };
    }
    // 播放受限：回退嗅探
    if (PLAY_FALLBACK !== 'none') {
      const probe = `https://hongguoduanju.com/novel/video_detail?series_id=${encodeURIComponent(parts[0] || '')}`;
      log('info', `play ${episodeId} 播放受限，回退嗅探 ${probe}`);
      return { url: probe, urls: [{ name: '嗅探', url: probe }], flag: '默认', header: {}, parse: 1, danmaku: '' };
    }
    return { urls: [], flag: '默认', header: {}, parse: 1, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw} 失败: ${e.message}`);
    return { urls: [], flag: '默认', header: {}, parse: 1, danmaku: '' };
  }
}
