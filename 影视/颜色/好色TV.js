// @name 好色TV
// @version 2.0.1
// @description hsex.icu/hsex1.icu 好色TV(片吧365)采集源：enter 入口下发 hid，纯正则零依赖解析，iframe 播放链还原 m3u8；搜索分页 search-N.htm
// @downloadURL https://raw.githubusercontent.com/f1161291/OmniBox-Spider/refs/heads/main/%E5%BD%B1%E8%A7%86/%E9%A2%9C%E8%89%B2/%E5%A5%BD%E8%89%B2TV.js

/*
 * v2.0.1 2026-12-18
 *  - 搜索分页修正：站点用 search-{n}.htm?search={kw}（page=1 用 search.htm，带 &page=1 会触发 403）。
 * v2.0.0 2026-12-18
 *  - 全量重写：主域 hsex.icu 对机房 IP 走 CF 硬封；镜像 hsex1.icu 可达。
 *  - 入口 /enter 下发 hid cookie（30min），列表/详情实测无 cookie 也 200，但仍尽量带 hid 提升稳定。
 *  - 分类：list-1.htm（最新）、top7_list-1.htm（周榜）、top_list-1.htm（月榜）、
 *          5min_list-1.htm（5分钟）、long_list-1.htm（10分钟）、hot_list-1.htm（最热）。
 *  - 卡片：div.col-xs-6.col-md-3 > a > div.image[style background-url] + h5 + var.duration。
 *  - 播放：详情 iframe src = player.centercdn.top/player.html?video_url={enc} →
 *          hsex1.icu/jmpres/{ts}/{token}/hls/{id}/index.m3u8 → 302 到真实 CDN m3u8（parse=0）。
 *  - 搜索：search.htm?search={kw}&page={n}（站点偶发「维护中」跳 x99dh.com，遇此返回空并打日志）。
 */

const SCRIPT_VERSION = '2.0.1';
const LOG_TAG = '[hsex]';

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) {
  OmniBox = {
    log(level, message) {
      try { process.stderr.write(`[${level}] ${message}\n`); } catch (_) {}
    },
    getCache() { return null; },
    setCache() {},
  };
}
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

async function log(level, message) {
  const msg = `${LOG_TAG} ${message}`;
  try { process.stderr.write(`[${level}] ${msg}\n`); } catch (_) {}
  if (OmniBox && typeof OmniBox.log === 'function') {
    try { Promise.resolve(OmniBox.log(level, msg)).catch(() => {}); } catch (_) {}
  }
}

const DEFAULT_HOSTS = [
  'https://hsex1.icu',
  'https://hsex.icu',
];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const CACHE_KEY_HOST = 'hsex:goodhost';
const CACHE_TTL = 6 * 3600;

const CLASSES = [
  { type_name: '最新', type_id: 'list' },
  { type_name: '周榜', type_id: 'top7' },
  { type_name: '月榜', type_id: 'top' },
  { type_name: '5分钟', type_id: '5min' },
  { type_name: '10分钟', type_id: 'long' },
  { type_name: '最热', type_id: 'hot' },
];

function hosts() {
  const env = process.env.HSEXTV_HOST || process.env.HSEX_HOST || '';
  const fromEnv = env.split(/[,，]/).map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return fromEnv.length ? fromEnv : DEFAULT_HOSTS.slice();
}

function categoryPath(tid, page) {
  const id = String(tid || 'list');
  const n = Math.max(1, Number(page) || 1);
  return id === 'list' ? `list-${n}.htm` : `${id}_list-${n}.htm`;
}

function absUrl(host, u) {
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  if (/^\/\//.test(u)) return `https:${u}`;
  return `${host}/${u.replace(/^\//, '')}`;
}

// ---------- 请求层：多结构兼容 + 状态码校验 + hid cookie ----------
function resBody(res) {
  if (res == null) return '';
  if (typeof res === 'string') return res;
  if (typeof res.body === 'string') return res.body;
  if (res.body && typeof res.body === 'object') return '';
  if (typeof res.data === 'string') return res.data;
  if (res.data && typeof res.data === 'object') return '';
  if (typeof res.content === 'string') return res.content;
  return '';
}

function statusOf(res) {
  if (res == null) return 0;
  const n = Number(res.statusCode != null ? res.statusCode : res.status);
  return Number.isFinite(n) ? n : 0;
}

let _hidCache = null;
async function getHid(host) {
  if (_hidCache && _hidCache.host === host) return _hidCache.hid;
  try {
    const res = await requestRaw(`${host}/enter`, { method: 'GET' });
    const setCookie = res && res.headers && (res.headers['set-cookie'] || res.headers.SetCookie);
    const arr = Array.isArray(setCookie) ? setCookie : (setCookie ? [setCookie] : []);
    for (const c of arr) {
      const m = String(c).match(/hid=([a-z0-9]+)/i);
      if (m) { _hidCache = { host, hid: m[1] }; return m[1]; }
    }
  } catch (e) { await log('warn', `getHid 失败: ${e.message || e}`); }
  return '';
}

async function requestRaw(url, opts = {}) {
  opts = opts || {};
  const headers = Object.assign({
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  }, opts.headers || {});
  if (opts.referer) headers['Referer'] = opts.referer;
  const hidHost = opts.hidHost;
  if (hidHost && !opts.noHid) {
    const hid = await getHid(hidHost);
    if (hid) headers['Cookie'] = `hid=${hid}`;
  }
  let res = null;
  if (OmniBox && typeof OmniBox.request === 'function') {
    try { res = await OmniBox.request(url, { method: opts.method || 'GET', headers }); }
    catch (e) { await log('warn', `OmniBox.request 异常: ${e.message || e}`); }
  }
  // 注意：脚本在宿主体内运行，无 Node http 模块兜底；request 失败时返回空结构。
  return res || { statusCode: 0, body: '', data: '' };
}

async function fetchHtml(host, path, opts = {}) {
  const url = `${host}/${String(path).replace(/^\//, '')}`;
  const isEnter = String(path) === 'enter';
  const res = await requestRaw(url, { hidHost: host, noHid: isEnter, referer: `${host}/enter`, headers: opts.headers });
  const body = resBody(res);
  const st = statusOf(res);
  if (st && (st < 200 || st >= 300)) {
    await log('warn', `fetch ${path} 状态码=${st} bodyLen=${body.length}`);
    return { ok: false, status: st, html: '' };
  }
  if (!body) { await log('warn', `fetch ${path} 空响应 status=${st}`); return { ok: false, status: st, html: '' }; }
  if (/站点维护中|请访问其他站点|Attention Required|Cloudflare/.test(body.slice(0, 800))) {
    await log('warn', `fetch ${path} 命中维护/拦截页`);
    return { ok: false, status: st, html: '' };
  }
  return { ok: true, status: st, html: body, url };
}

async function pickHost() {
  const list = hosts();
  // 优先用缓存里的可用域名
  try {
    const cached = await OmniBox.getCache(CACHE_KEY_HOST);
    if (cached) {
      const hit = list.find(h => h === cached);
      if (hit) return hit;
    }
  } catch (_) {}
  for (const h of list) {
    const r = await fetchHtml(h, 'enter', {});
    if (r.ok && /col-xs-6|片吧365|video-/.test(r.html)) {
      try { await OmniBox.setCache(CACHE_KEY_HOST, h, CACHE_TTL); } catch (_) {}
      await log('info', `选定可用域名 ${h}`);
      return h;
    }
    await log('warn', `域名 ${h} 不可用 status=${r.status}`);
  }
  return list[0];
}

// ---------- 解析 ----------
function parseCards(html, host) {
  const list = [];
  // 每个卡片整体切块，再在块内取各字段，避免跨卡片串位
  const blockRe = /<div\s+class="col-xs-6\s+col-md-3"([\s\S]*?)(?=<div\s+class="col-xs-6\s+col-md-3"|$)/g;
  let bm;
  while ((bm = blockRe.exec(html)) !== null) {
    const block = bm[1] || '';
    const hrefM = block.match(/<a[^>]*href="([^"]*video-\d+\.htm)"[^>]*>/i) || block.match(/<a[^>]*href="([^"]+\.htm)"[^>]*>/i);
    const picM = block.match(/class="image"[^>]*style="[^"]*url\(['"]?([^'")]+)['"]?\)/i);
    const nameM = block.match(/<h5>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i);
    const durM = block.match(/<var\s+class="duration">([\s\S]*?)<\/var>/i);
    const viewsM = block.match(/(\d+\.?\d*[kKmM]?)次观看/);
    if (!hrefM) continue;
    const href = (hrefM[1] || '').trim();
    const id = href.split('/').pop().replace(/^video-/, '').replace(/\.htm$/, '');
    if (!id) continue;
    const vodName = nameM ? String(nameM[1]).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim() : '未知';
    let remark = durM ? String(durM[1]).trim() : '';
    if (viewsM) remark += (remark ? ' · ' : '') + viewsM[1] + '次观看';
    list.push({
      vod_id: id,
      vod_name: vodName || '未知',
      vod_pic: absUrl(host, picM ? (picM[1] || '').trim() : ''),
      vod_remarks: remark || 'HD',
    });
  }
  // 去重
  const seen = new Set();
  return list.filter(x => { if (seen.has(x.vod_id)) return false; seen.add(x.vod_id); return true; });
}

function parsePageCount(html) {
  const seg = (html.match(/pagination1[\s\S]{0,2500}/) || [''])[0];
  const nums = [];
  // 分类页 list-N.htm、搜索页 search-N.htm
  const re = /<a[^>]*href="[^"]*(?:list|search)-(\d+)\.htm[^"]*"[^>]*>\s*([^<]*)<\/a>/g;
  let m;
  while ((m = re.exec(seg)) !== null) {
    const label = String(m[2] || '').trim();
    if (/^\d+$/.test(label)) nums.push(Number(label));
  }
  // 「...1000」这类末页数字在 label 内
  const tail = seg.match(/\/[^>]*>(\d{2,})<\/a>/);
  if (tail) nums.push(Number(tail[1]));
  return nums.length ? Math.max.apply(null, nums) : 1;
}

function decodeIframePlayUrl(html, host) {
  // 详情里的 iframe：player.html?video_url=<encoded m3u8>&poster_url=<enc>
  let m = html.match(/player\.html\?video_url=([^"'\s&]+)/i);
  if (!m) {
    // 兼容 videoUrl = 'xxx.m3u8' 旧结构
    m = html.match(/videoUrl\s*=\s*['"]([^'"]+\.m3u8)['"]/i);
    if (m) return absUrl(host, m[1].replace(/\\\//g, '/'));
    return '';
  }
  let raw = m[1];
  // URLSearchParams 解码用的百分号编码
  try { raw = decodeURIComponent(raw); } catch (_) {}
  // 原始 m3u8 若是 https 开头直接可用
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\\\//g, '/');
  // 否则 player.js 里是 base64url(JSON)：{ss:[[1,url]]}
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64, 'base64').toString('utf8');
    const obj = JSON.parse(json);
    if (obj && obj.ss && obj.ss[0] && obj.ss[0][1]) return String(obj.ss[0][1]);
  } catch (_) {}
  return '';
}

// ---------- 五方法 ----------
async function home(params, context) {
  await log('info', `home 入参=${JSON.stringify(params || {})}`);
  const host = await pickHost();
  let list = [];
  const r = await fetchHtml(host, 'list-1.htm', {});
  if (r.ok) list = parseCards(r.html, host);
  await log('info', `home host=${host} list=${list.length}`);
  return { class: CLASSES.slice(), list };
}

async function category(params, context) {
  const p = params || {};
  const tid = p.type_id || p.categoryId || p.id || 'list';
  const page = p.page || p.pg || 1;
  await log('info', `category 入参 tid=${tid} page=${page}`);
  const host = await pickHost();
  const path = categoryPath(tid, page);
  const r = await fetchHtml(host, path, {});
  let list = [];
  let pagecount = 1;
  if (r.ok) { list = parseCards(r.html, host); pagecount = parsePageCount(r.html); }
  await log('info', `category ${path} list=${list.length} pagecount=${pagecount}`);
  return {
    page: Number(page) || 1,
    pagecount,
    limit: list.length,
    total: pagecount * list.length,
    list,
  };
}

async function detail(params, context) {
  const p = params || {};
  const rawId = p.videoId || p.video_id || p.vod_id || p.vodId || p.id || p.ids || '';
  const id = String(Array.isArray(rawId) ? rawId[0] : rawId).replace(/^video-/, '').replace(/\.htm$/, '').split('/').pop();
  await log('info', `detail 入参 id=${id}`);
  if (!id) return { list: [] };
  const host = await pickHost();
  const r = await fetchHtml(host, `video-${id}.htm`, {});
  if (!r.ok) { await log('warn', `detail ${id} 拉取失败 status=${r.status}`); return { list: [] }; }
  const html = r.html;

  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  let vodName = titleMatch ? String(titleMatch[1]).replace(/-\s*片吧365.*$/, '').trim() : `视频 ${id}`;
  const picMatch = html.match(/poster_url=([^"'&\s]+)/i) || html.match(/<img[^>]+src="([^"]+\.(?:jpg|webp|png))"/i);
  let vodPic = '';
  if (picMatch) {
    try { vodPic = decodeURIComponent(picMatch[1]); } catch (_) { vodPic = picMatch[1]; }
    vodPic = absUrl(host, vodPic.replace(/\\\//g, '/'));
  }
  const durationMatch = html.match(/<var\s+class="duration">([\s\S]*?)<\/var>/i) || html.match(/时长[：:]\s*([0-9:]+)/);
  const remarks = durationMatch ? String(durationMatch[1]).trim() : '';

  const m3u8 = decodeIframePlayUrl(html, host);
  const playId = m3u8 || '暂无地址';
  await log('info', `detail ${id} 标题=${vodName} 播放=${m3u8 ? m3u8.slice(0, 90) + '…' : '无'}`);

  return {
    list: [{
      vod_id: id,
      vod_name: vodName,
      vod_pic: vodPic,
      vod_remarks: remarks,
      vod_play_from: '好色TV',
      vod_play_sources: [{ name: '好色TV', episodes: [{ name: '正片', playId }] }],
      vod_play_url: `正片$${playId}`,
    }],
  };
}

async function search(params, context) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.key || p.search || '').trim();
  const page = Number(p.page || p.pg || 1) || 1;
  await log('info', `search 入参 kw=${kw} page=${page}`);
  if (!kw) return { list: [], page, pagecount: 1, limit: 0, total: 0 };
  const host = await pickHost();
  // 站点搜索分页是 search-{n}.htm?search={kw}；page=1 用 search.htm（带 &page=1 会触发 403 拦截）
  const path = page > 1
    ? `search-${page}.htm?search=${encodeURIComponent(kw)}`
    : `search.htm?search=${encodeURIComponent(kw)}`;
  const r = await fetchHtml(host, path, { referer: `${host}/enter` });
  let list = [];
  let pagecount = 1;
  if (r.ok) { list = parseCards(r.html, host); pagecount = parsePageCount(r.html); }
  await log('info', `search "${kw}" list=${list.length} pagecount=${pagecount}`);
  return { page, pagecount, limit: list.length, total: pagecount * list.length, list };
}

async function play(params, context) {
  const p = params || {};
  let playId = String(p.playId || p.url || p.id || p.videoUrl || '').trim();
  if (!playId) return { urls: [], flag: '', header: {}, parse: 0 };
  // 若 playId 还是播放页 iframe（player.html?video_url=...），还原 m3u8
  if (/player\.html\?video_url=/i.test(playId)) {
    try { playId = decodeIframePlayUrl(`x="player.html?video_url=${playId.split('video_url=')[1].split('&')[0]}"`, ''); } catch (_) {}
  }
  const header = { 'User-Agent': UA, 'Referer': 'https://hsex1.icu/' };
  await log('info', `play url=${playId.slice(0, 100)}`);
  return {
    urls: [{ name: '好色TV', url: playId }],
    url: playId,
    flag: '好色TV',
    header,
    parse: 0,
  };
}

const exportsObj = { home, category, detail, search, play };

if (runner && typeof runner.run === 'function') {
  runner.run(exportsObj);
} else if (require.main === module) {
  (async () => {
    const method = process.argv[2] || 'home';
    const params = process.argv[3] ? JSON.parse(process.argv[3]) : {};
    const out = await (exportsObj[method] || home)(params, {});
    process.stderr.write(`[debug] ${method} done\n`);
    process.stdout.write(JSON.stringify(out));
  })().catch(e => process.stderr.write(`[debug] ERR ${e.stack || e}\n`));
}

module.exports = exportsObj;
