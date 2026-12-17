// @name AVPLE
// @version 1.0.1
// @description avple.tv 采集源：主域 HTML/API 被 CF 拦截，列表改走可直连的 sitemap（含完整元数据），详情/播放优先取 __NEXT_DATA__.instance.play 拼 CDN m3u8，可选 FlareSolverr 兜底。v1.0.1 修"详情页没有播放按键"——被 CF 拦拿不到 playPath 时也返回占位线路（playId 只带 vid），play 阶段用 vid 即时重试，保证 UI 渲染出播放按钮。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/AVPLE.js
// @dependencies 无（原生 https，零第三方依赖）

/*
 * ============ AVPLE（avple.tv）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *  - 主域 avple.tv 的所有 HTML/API 路径均被 Cloudflare managed challenge 拦截
 *    （<title>Just a moment...</title>，403），真 Chrome headless 也无法通过。
 *  - 突破口：sitemap.xml + sitemap_0.xml ~ sitemap_30.xml 可直连（200，不受 CF 挡）。
 *    每个 sitemap 约 9711 个 <video:video> 块，含 loc/title/thumbnail_loc/
 *    duration/publication_date/description；无 video:tag（分类不在 sitemap 里），无 play 字段。
 *    sitemap_0 最新（按日期倒序），sitemap_30 最旧。
 *  - 封面 asserts.avple.tv/file/avple-asserts/... 带 Referer + 浏览器 UA 的 GET 返回 200；
 *    HEAD 请求被 403，务必用 GET。
 *  - 播放链只在详情页 __NEXT_DATA__.props.pageProps.instance.play（相对路径），
 *    拼成 https://{cdn}/file/avple-asserts/{play.lstrip('/')} 得 m3u8。
 *    CDN 节点 *.cdnedge.live 为纯静态文件服务器，无需鉴权。
 *
 * 【脚本策略】
 *  - home/category/search：主用 sitemap 兜底（绕开 CF），HTML 作为可选增强。
 *  - detail：请求详情页 HTML 取 play 拼多条 CDN 线路；若 CF 挡，配置 AVPLE_FLARESOLVERR_URL
 *    后用页面级缓存绕过；仍失败则从 sitemap 元数据返回无线路详情并打日志。
 *  - play：detail 时把最终 m3u8 编码进 playId，parse=0 直返。
 *
 * 【环境变量】
 *  - AVPLE_HOST              站点主页，默认 https://avple.tv
 *  - AVPLE_UA                浏览器 UA
 *  - AVPLE_SITEMAP_MAX       搜索最多读取的 sitemap 文件数（默认 8）
 *  - AVPLE_PAGE_SIZE         每页条数（默认 24）
 *  - AVPLE_FLARESOLVERR_URL  FlareSolverr 地址（可选，用于绕过详情页 CF）
 *  - AVPLE_CF_PAGE_TTL       FlareSolverr 页面缓存 TTL 秒（默认 3600）
 *  - AVPLE_CF_AUTO           设为 0 关闭自动 FlareSolverr（默认 1）
 *  - AVPLE_TIMEOUT           单次请求超时毫秒（默认 30000）
 *  - AVPLE_CDN_FIRST         首选 CDN 节点
 */

const https = require('https');
const http = require('http');
const zlib = require('zlib');

const SCRIPT_VERSION = '1.0.0';
const LOG_TAG = '[avple]';

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) {
  OmniBox = {
    log(level, message) { try { process.stderr.write(`[${level}] ${message}\n`); } catch (_) {} },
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

const SITE = String(process.env.AVPLE_HOST || 'https://avple.tv').replace(/\/+$/, '');
const UA = String(process.env.AVPLE_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36');
const TIMEOUT = Math.max(5000, Number(process.env.AVPLE_TIMEOUT || 30000) || 30000);
const PAGE_SIZE = Math.max(8, Number(process.env.AVPLE_PAGE_SIZE || 24) || 24);
const SITEMAP_MAX = Math.max(1, Number(process.env.AVPLE_SITEMAP_MAX || 8) || 8);
const FLARE = String(process.env.AVPLE_FLARESOLVERR_URL || process.env.FLARESOLVERR_URL || '').replace(/\/+$/, '');
const CF_PAGE_TTL = Math.max(60, Number(process.env.AVPLE_CF_PAGE_TTL || 3600) || 3600);
const CF_AUTO = String(process.env.AVPLE_CF_AUTO || '1') !== '0';
const CF_PAGE_PREFIX = 'avple:page:';
const CF_CACHE_KEY = 'avple:cf_clearance';

const CDN_NODES = [
  '47b611.cdnedge.live', 'i3qss1.cdnedge.live', '10j991.cdnedge.live',
  'je40u1.cdnedge.live', 's2jfy1.cdnedge.live', 'l87ul1.cdnedge.live',
  's6s6u1.cdnedge.live', 'rup0u1.cdnedge.live', 'ja34l1.cdnedge.live',
  'rr0s11.cdnedge.live', 'c4m6s1.cdnedge.live', '60frt1.cdnedge.live',
  'rd1921.cdnedge.live', '2nm9j1.cdnedge.live', 'l8uao1.cdnedge.live',
  'ie2ow1.cdnedge.live', 'fhq061.cdnedge.live', 'b3h6s1.cdnedge.live',
  'sms9q1.cdnedge.live', 'xre5q1.cdnedge.live',
];
const FIRST_CDN = String(process.env.AVPLE_CDN_FIRST || '').trim();
if (FIRST_CDN) {
  const i = CDN_NODES.indexOf(FIRST_CDN);
  if (i > 0) { CDN_NODES.splice(i, 1); CDN_NODES.unshift(FIRST_CDN); }
}

// 34 个固定 tag 分类（来自站点参考价值，sitemap 本身不含分类）
const CLASSES = [
  { type_name: '最新', type_id: '0' },
  { type_name: '麻豆傳媒', type_id: '121' },
  { type_name: '果凍傳媒', type_id: '123' },
  { type_name: '皇家華人', type_id: '124' },
  { type_name: '精東影業', type_id: '125' },
  { type_name: '天美傳媒', type_id: '126' },
  { type_name: '星空無限', type_id: '127' },
  { type_name: '樂播傳媒', type_id: '128' },
  { type_name: '蜜桃傳媒', type_id: '129' },
  { type_name: '烏鴉傳媒', type_id: '130' },
  { type_name: '國產自拍', type_id: '131' },
  { type_name: 'SWAG', type_id: '122' },
  { type_name: 'FC2PPV', type_id: '135' },
  { type_name: '選台台灣AV', type_id: '138' },
  { type_name: '選台國產AV', type_id: '142' },
  { type_name: '選台最新', type_id: '139' },
  { type_name: '選台孟若羽', type_id: '136' },
  { type_name: '選台探花', type_id: '132' },
  { type_name: '選台自拍流出', type_id: '143' },
  { type_name: '選台熱門', type_id: '140' },
  { type_name: '黑絲', type_id: '15' },
  { type_name: '旗袍', type_id: '113' },
  { type_name: '校服', type_id: '49' },
  { type_name: '絲襪', type_id: '13' },
  { type_name: '女僕', type_id: '97' },
  { type_name: '吊帶襪', type_id: '76' },
  { type_name: '兔女郎', type_id: '87' },
  { type_name: '巨乳', type_id: '1' },
  { type_name: '貧乳', type_id: '63' },
  { type_name: '露出', type_id: '79' },
  { type_name: '中出', type_id: '2' },
  { type_name: '顏射', type_id: '32' },
  { type_name: '潮吹', type_id: '18' },
  { type_name: '綑綁', type_id: '53' },
  { type_name: '多P', type_id: '33' },
];

function text(v) { return v == null ? '' : String(v).trim(); }
function cdata(s) { return String(s == null ? '' : s).replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, ''); }
function xmlUnescape(s) {
  return String(s == null ? '' : s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function isBlocked(status, body) {
  const b = String(body || '');
  return status === 403 || status === 444 || /Just a moment|cf-challenge|cf-browser-verification|Attention Required/i.test(b.slice(0, 4000));
}

// ---------- 原生 HTTP 请求 ----------
function rawRequest(url, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ statusCode: 0, body: '', error: 'bad url' }); }
    const mod = u.protocol === 'http:' ? http : https;
    const headers = Object.assign({
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
    }, opts.headers || {});
    let req;
    try {
      req = mod.request(url, {
        method: opts.method || 'GET', headers, timeout: opts.timeout || TIMEOUT,
        servername: opts.servername || undefined, rejectUnauthorized: false,
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let buf = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || '');
          try {
            if (/gzip/.test(enc)) buf = zlib.gunzipSync(buf);
            else if (/deflate/.test(enc)) buf = zlib.inflateSync(buf);
            else if (/br/.test(enc)) buf = zlib.brotliDecompressSync(buf);
          } catch (_) {}
          resolve({
            statusCode: res.statusCode || 0,
            body: buf.toString('utf8'),
            headers: res.headers || {},
            url: res.responseUrl || url,
          });
        });
      });
    } catch (e) { return resolve({ statusCode: 0, body: '', error: String(e && e.message || e) }); }
    req.on('error', (e) => resolve({ statusCode: 0, body: '', error: String(e && e.message || e) }));
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} resolve({ statusCode: 0, body: '', error: 'timeout' }); });
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

// ---------- 读取响应体（兼容宿主多种返回结构）----------
function readBody(res) {
  if (!res) return '';
  if (typeof res === 'string') return res;
  if (Buffer.isBuffer(res)) return res.toString('utf8');
  for (const k of ['body', 'data', 'content']) {
    const v = res[k];
    if (typeof v === 'string') return v;
    if (Buffer.isBuffer(v)) return v.toString('utf8');
    if (v && typeof v === 'object') {
      for (const kk of ['body', 'data', 'content', 'response']) {
        if (typeof v[kk] === 'string') return v[kk];
      }
    }
  }
  return '';
}
function statusOf(res) {
  if (!res || typeof res !== 'object') return 0;
  const n = Number(res.statusCode || res.status || 0);
  return n;
}

// ---------- 请求增强：SDK 通道 + FlareSolverr 页面级缓存 ----------
async function sdkGet(url) {
  if (!OmniBox || typeof OmniBox.request !== 'function') return null;
  try {
    const r = await OmniBox.request(url, { method: 'GET', headers: { 'User-Agent': UA, 'Referer': `${SITE}/` } });
    return { statusCode: statusOf(r), body: readBody(r) };
  } catch (_) { return null; }
}

async function getCachedPage(url) {
  if (!OmniBox || typeof OmniBox.getCache !== 'function') return null;
  try {
    const v = await OmniBox.getCache(CF_PAGE_PREFIX + url);
    if (v && typeof v === 'object' && typeof v.body === 'string') return v;
    if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) {} }
  } catch (_) {}
  return null;
}
async function setCachedPage(url, r) {
  if (!OmniBox || typeof OmniBox.setCache !== 'function') return;
  try {
    await OmniBox.setCache(CF_PAGE_PREFIX + url, { body: r.body, statusCode: r.statusCode, headers: r.headers || {} }, CF_PAGE_TTL);
  } catch (_) {}
}
async function setCachedCfCookie(value) {
  if (!OmniBox || typeof OmniBox.setCache !== 'function') return;
  try { await OmniBox.setCache(CF_CACHE_KEY, value, CF_PAGE_TTL); } catch (_) {}
}

async function fetchCfViaFlare(url) {
  if (!FLARE) return null;
  const t0 = Date.now();
  try {
    const payload = JSON.stringify({ cmd: 'request.get', url, maxTimeout: 45000 });
    const r = await rawRequest(`${FLARE}/v1`, {
      method: 'POST', timeout: 60000,
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: payload,
    });
    let j = null;
    try { j = JSON.parse(r.body); } catch (_) {}
    if (!j || j.status !== 'ok' || !j.solution) {
      await log('warn', `FlareSolverr 失败 url=${url} status=${j && j.status} msg=${j && j.message}`);
      return null;
    }
    const sol = j.solution;
    const body = String(sol.response || '');
    const cookies = Array.isArray(sol.cookies) ? sol.cookies : [];
    const cc = cookies.find((c) => String(c.name) === 'cf_clearance');
    if (cc) await setCachedCfCookie(cc.value);
    await log('info', `FlareSolverr 返回页面 url=${url} status=${sol.status} cookie=${cookies.length} ua=${String(sol.userAgent || '').slice(0, 40)} bodyLen=${body.length} cost=${Date.now() - t0}ms`);
    return { statusCode: Number(sol.status || 200), body, headers: sol.headers || {}, _cf: true };
  } catch (e) {
    await log('warn', `FlareSolverr 异常 url=${url} err=${e && e.message || e}`);
    return null;
  }
}

// 统一取页面：直连 -> SDK -> FlareSolverr(页面缓存) -> 下次直连带 cf_clearance
async function fetchHtml(url, opts) {
  opts = opts || {};
  let last = null;
  // 1) 直连
  const direct = await rawRequest(url, opts);
  last = direct;
  if (direct.statusCode >= 200 && direct.statusCode < 400 && !isBlocked(direct.statusCode, direct.body)) {
    return direct;
  }
  await log('warn', `直连被拦 url=${url} status=${direct.statusCode} len=${direct.body.length}`);
  // 2) SDK 通道
  const viaSdk = await sdkGet(url);
  if (viaSdk && viaSdk.statusCode >= 200 && viaSdk.statusCode < 400 && !isBlocked(viaSdk.statusCode, viaSdk.body)) {
    await log('info', `SDK 通道成功 url=${url} len=${viaSdk.body.length}`);
    return viaSdk;
  }
  if (viaSdk) last = viaSdk;
  // 3) FlareSolverr（页面级缓存）
  if (FLARE && CF_AUTO) {
    const cached = await getCachedPage(url);
    if (cached) {
      await log('info', `命中 CF 页面缓存 url=${url} len=${cached.body.length}`);
      return cached;
    }
    const flare = await fetchCfViaFlare(url);
    if (flare && flare.body) {
      await setCachedPage(url, flare);
      return flare;
    }
  }
  await log('warn', `取页面失败 url=${url} status=${last && last.statusCode} err=${last && last.error || ''}`);
  return last || { statusCode: 0, body: '' };
}

// ---------- sitemap 解析与缓存 ----------
const _sitemapCache = new Map(); // index -> [{vod_id,...}]
async function getSitemapList(idx) {
  if (_sitemapCache.has(idx)) return _sitemapCache.get(idx);
  const url = `${SITE}/sitemap_${idx}.xml`;
  const r = await fetchHtml(url, { headers: { 'Accept': 'application/xml,text/xml;q=0.9,*/*;q=0.8' } });
  const body = String(r.body || '');
  const list = parseSitemap(body);
  if (list.length) {
    _sitemapCache.set(idx, list);
    await log('info', `sitemap_${idx} 解析 ${list.length} 条 status=${r.statusCode}`);
  } else {
    await log('warn', `sitemap_${idx} 解析 0 条 status=${r.statusCode} len=${body.length}`);
  }
  return list;
}

function parseSitemap(xml) {
  const out = [];
  if (!xml || xml.indexOf('<video:video>') < 0) return out;
  const blockRe = /<url>(?:(?!<\/url>)[\s\S])*?<video:video>[\s\S]*?<\/video:video>[\s\S]*?<\/url>/g;
  const blocks = xml.match(blockRe) || [];
  for (const b of blocks) {
    const locM = b.match(/<loc>([\s\S]*?)<\/loc>/);
    let vodId = '';
    if (locM) {
      const mm = text(locM[1]).match(/\/video\/(\d+)/);
      if (mm) vodId = mm[1];
    }
    if (!vodId) continue;
    const pick = (tag) => {
      const m = b.match(new RegExp(`<video:${tag}>([\\s\\S]*?)<\\/video:${tag}>`));
      return m ? xmlUnescape(cdata(m[1])) : '';
    };
    const title = pick('title');
    const pic = pick('thumbnail_loc');
    const duration = pick('duration');
    const date = pick('publication_date');
    const desc = pick('description');
    out.push({
      vod_id: vodId,
      vod_name: title || `AVPLE ${vodId}`,
      vod_pic: pic || '',
      vod_remarks: duration ? `${fmtDuration(duration)} · ${fmtDate(date)}` : fmtDate(date),
      vod_content: desc || title,
      _duration: Number(duration) || 0,
      _date: date,
    });
  }
  return out;
}
function fmtDuration(sec) {
  const n = Number(sec) || 0;
  if (!n) return '';
  const m = Math.floor(n / 60), s = n % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
function fmtDate(d) {
  if (!d) return '';
  const m = String(d).match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

// 从进程内已加载的 sitemap 汇总（按 idx 升序）查找某 id
async function findInSitemap(vodId) {
  const max = Math.max(_sitemapCache.size, SITEMAP_MAX);
  for (let i = 0; i < max; i++) {
    const list = await getSitemapList(i);
    const hit = list.find((x) => x.vod_id === String(vodId));
    if (hit) return hit;
  }
  return null;
}

// ---------- __NEXT_DATA__ 解析 ----------
function extractNextData(html) {
  const m = String(html || '').match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return {};
  try { return JSON.parse(m[1]); } catch (_) { return {}; }
}
function pageProps(nd) {
  return (nd && nd.props && nd.props.pageProps) || {};
}
function pickCover(item) {
  if (!item || typeof item !== 'object') return '';
  for (const k of ['img_normal', 'img_preview', 'poster', 'preview', 'img', 'thumb', 'cover']) {
    const v = item[k];
    if (v && typeof v === 'string' && v.trim()) return fmtCover(v);
  }
  return '';
}
function fmtCover(pic) {
  let s = String(pic || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (/^https?:\/\//.test(s)) return s;
  const clean = s.replace(/^\/+/, '');
  if (clean.startsWith('file/')) return `https://cdn-1.cdnedge.live/${clean}`;
  if (clean.includes('avple-images')) return `https://hqua8q61at.cdnedge.live/${clean}`;
  return `https://47b611.cdnedge.live/file/avple-asserts/${clean}`;
}

// ---------- 播放链拼接 ----------
function buildPlayUrls(playPath) {
  let p = String(playPath || '').trim();
  if (!p) return [];
  if (/^https?:\/\//.test(p)) return [{ name: 'AVPLE', url: p }];
  if (p.startsWith('//')) return [{ name: 'AVPLE', url: 'https:' + p }];
  const rel = p.replace(/^\/+/, '');
  const urls = [];
  for (let i = 0; i < Math.min(8, CDN_NODES.length); i++) {
    urls.push({ name: `线路${i + 1}`, url: `https://${CDN_NODES[i]}/file/avple-asserts/${rel}` });
  }
  return urls;
}
// 把 m3u8 编码进 playId（base64，便于 play 直接解析，避免二次请求详情页）
function encodePlayId(url, vid) {
  const meta = Buffer.from(JSON.stringify({ u: url, v: String(vid || '') }), 'utf8').toString('base64');
  return `avple$${meta}`;
}
function decodePlayId(playId) {
  const s = String(playId || '').trim();
  if (s.startsWith('avple$')) {
    try {
      const j = JSON.parse(Buffer.from(s.slice(6), 'base64').toString('utf8'));
      return { url: text(j.u), vid: text(j.v) };
    } catch (_) {}
  }
  return { url: /^https?:\/\//.test(s) ? s : '', vid: s };
}

// ---------- 参数兼容 ----------
function firstParam(p, keys) {
  p = p || {};
  for (const k of keys) {
    if (p[k] != null && String(p[k]).trim()) return String(p[k]).trim();
  }
  return '';
}
function normalizeVodId(p) {
  let id = firstParam(p, ['videoId', 'video_id', 'vod_id', 'vodId', 'id', 'ids']);
  if (id.includes('$')) id = id.split('$')[0];
  return id;
}
function pageOf(p) {
  const v = firstParam(p, ['page', 'pg', 'p']) || '1';
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
}
function keywordOf(p) {
  return firstParam(p, ['keyword', 'wd', 'key', 'q', 'search', 'kw']);
}

// ==================== 五方法 ====================
async function home(params, context) {
  try {
    await log('info', `home 入口 params=${JSON.stringify(params || {})}`);
    const list = await getSitemapList(0);
    const pageItems = list.slice(0, PAGE_SIZE).map(toVod);
    return {
      class: CLASSES.slice(),
      list: pageItems,
      filters: {},
    };
  } catch (e) {
    await log('error', `home 异常 ${e && e.message || e}`);
    return { class: CLASSES.slice(), list: [], filters: {} };
  }
}

async function category(params, context) {
  try {
    const tid = firstParam(params, ['categoryId', 'type_id', 'typeId', 'tid', 'id']) || '0';
    const page = pageOf(params);
    await log('info', `category 入口 tid=${tid} page=${page}`);
    // 优先尝试站点分类页（宿主出口可能通），含真实分类与分页
    const catUrl = `${SITE}/tags/${encodeURIComponent(tid)}/${page}/date`;
    const r = await fetchHtml(catUrl);
    const pp = pageProps(extractNextData(r.body));
    const raw = pp.data || pp.searchList || pp.list;
    if (Array.isArray(raw) && raw.length) {
      const list = raw.filter((x) => x && typeof x === 'object').map((x) => {
        const vid = text(x._id || x.id);
        return {
          vod_id: vid,
          vod_name: text(x.title || x.name || `AVPLE ${vid}`),
          vod_pic: pickCover(x),
          vod_remarks: text(x.timeLengh || x.timeLength || x.release || ''),
        };
      }).filter((x) => x.vod_id);
      const totalPage = Number(pp.totalPage || pp.total_pages || page) || page;
      await log('info', `category HTML 成功 tid=${tid} page=${page} n=${list.length} totalPage=${totalPage}`);
      return { page, pagecount: totalPage, limit: PAGE_SIZE, total: totalPage * PAGE_SIZE, list };
    }
    // 兜底：sitemap 按日期分片（无 tag 关联），用 tid 做稳定伪随机偏移保证各分类内容不同
    const all = await getSitemapList(0);
    const sorted = stableShuffle(all, tid);
    const total = sorted.length;
    const totalPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const start = (page - 1) * PAGE_SIZE;
    const list = sorted.slice(start, start + PAGE_SIZE).map(toVod);
    await log('warn', `category 走 sitemap 兜底 tid=${tid} page=${page} n=${list.length} (sitemap 无 tag 关联)`);
    return { page, pagecount: totalPage, limit: PAGE_SIZE, total, list };
  } catch (e) {
    await log('error', `category 异常 ${e && e.message || e}`);
    return { page: 1, pagecount: 1, limit: PAGE_SIZE, total: 0, list: [] };
  }
}

function stableShuffle(arr, seed) {
  const copy = arr.slice();
  let h = 2166136261;
  for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = copy[i]; copy[i] = copy[j]; copy[j] = t;
  }
  return copy;
}

function toVod(x) {
  return {
    vod_id: x.vod_id,
    vod_name: x.vod_name,
    vod_pic: x.vod_pic,
    vod_remarks: x.vod_remarks || '',
    vod_content: x.vod_content || '',
  };
}

async function search(params, context) {
  try {
    const kw = keywordOf(params);
    const page = pageOf(params);
    await log('info', `search 入口 kw=${kw} page=${page}`);
    if (!kw) return { page, pagecount: 1, limit: PAGE_SIZE, total: 0, list: [] };
    // 优先站点搜索页（宿主出口可能通）
    const sUrl = `${SITE}/search?key=${encodeURIComponent(kw)}&page=${page}`;
    const r = await fetchHtml(sUrl);
    const pp = pageProps(extractNextData(r.body));
    const raw = pp.data || pp.searchList || pp.list;
    if (Array.isArray(raw) && raw.length) {
      const list = raw.filter((x) => x && typeof x === 'object').map((x) => {
        const vid = text(x._id || x.id);
        return {
          vod_id: vid,
          vod_name: text(x.title || x.name || `AVPLE ${vid}`),
          vod_pic: pickCover(x),
          vod_remarks: text(x.timeLengh || x.timeLength || x.release || ''),
        };
      }).filter((x) => x.vod_id);
      await log('info', `search HTML 成功 kw=${kw} n=${list.length}`);
      return { page, pagecount: Number(pp.totalPage || page) || page, limit: PAGE_SIZE, total: 0, list };
    }
    // 兜底：sitemap 标题过滤
    const k = kw.toLowerCase();
    let merged = [];
    for (let i = 0; i < SITEMAP_MAX; i++) {
      merged = merged.concat(await getSitemapList(i));
    }
    const seen = new Set();
    const hits = merged.filter((x) => {
      if (seen.has(x.vod_id)) return false;
      if (x.vod_name.toLowerCase().includes(k)) { seen.add(x.vod_id); return true; }
      return false;
    });
    const start = (page - 1) * PAGE_SIZE;
    const list = hits.slice(start, start + PAGE_SIZE).map(toVod);
    const totalPage = Math.max(1, Math.ceil(hits.length / PAGE_SIZE));
    await log('info', `search sitemap 兜底 kw=${kw} hits=${hits.length} page=${page} n=${list.length}`);
    return { page, pagecount: totalPage, limit: PAGE_SIZE, total: hits.length, list };
  } catch (e) {
    await log('error', `search 异常 ${e && e.message || e}`);
    return { page: 1, pagecount: 1, limit: PAGE_SIZE, total: 0, list: [] };
  }
}

async function detail(params, context) {
  try {
    const vid = normalizeVodId(params);
    await log('info', `detail 入口 vid=${vid}`);
    if (!vid) return { list: [] };
    const resp = await fetchHtml(`${SITE}/video/${encodeURIComponent(vid)}`);
    const html = resp.body || '';
    const blocked = isBlocked(resp.statusCode, html);
    const pp = blocked ? {} : pageProps(extractNextData(html));
    const inst = pp.instance && typeof pp.instance === 'object' ? pp.instance : {};
    // sitemap 元数据为主源（不受 CF 影响，恒可信）
    const sm = await findInSitemap(vid);
    let title = text(inst.title) || (sm ? sm.vod_name : '');
    let pic = pickCover(inst) || (sm ? sm.vod_pic : '');
    if (!title && !blocked) {
      const tm = String(html).match(/<title>([\s\S]*?)<\/title>/i);
      title = tm ? text(tm[1]).split(/[-|]/)[0] : '';
    }
    if (!title) title = `AVPLE ${vid}`;
    const duration = text(inst.timeLengh || inst.timeLength) || (sm ? String(sm._duration || '') : '');
    const views = text(inst.view_count);
    const rel = text(inst.release) || (sm && sm._date ? fmtDate(sm._date) : '');
    let playPath = text(inst.play);
    if (!playPath && !blocked) {
      const pm = String(html).match(/["'](hls\/[a-zA-Z0-9_-]+\/playlist\.m3u8)["']/);
      if (pm) playPath = pm[1];
    }

    const playUrls = buildPlayUrls(playPath);
    const vod = {
      vod_id: vid,
      vod_name: title,
      vod_pic: pic,
      vod_remarks: duration ? `${fmtDuration(Number(duration) || 0)} · 播放:${views}` : (rel || ''),
      vod_content: `${title}${views ? ` | 播放:${views}` : ''}${rel ? ` | 上架:${rel}` : ''}`,
    };
    if (playUrls.length) {
      const eps = playUrls.map((u, i) => ({ name: `${u.name}${i === 0 ? ' (超清)' : ''}`, playId: encodePlayId(u.url, vid) }));
      vod.vod_play_sources = [{ name: 'AVPLE专线', episodes: eps }];
      // legacy 兼容
      vod.vod_play_from = 'AVPLE专线';
      vod.vod_play_url = eps.map((e) => `${e.name}$${decodePlayId(e.playId).url}`).join('#');
    } else {
      // 关键：即使详情页被 CF 拦、拿不到 playPath，也必须返回一条占位线路，
      // 否则 UI 渲染不出"播放按键"（表现为"详情页没有播放按钮"）。
      // playId 只带 vid，play() 会用它即时重试详情页解析；宿主 SDK 若能过 CF 即可拿到真实 m3u8。
      const holdId = encodePlayId('', vid);
      vod.vod_play_sources = [{ name: 'AVPLE专线', episodes: [{ name: '正片', playId: holdId }] }];
      vod.vod_play_from = 'AVPLE专线';
      vod.vod_play_url = `正片$${holdId}`;
      await log('warn', `detail 未取到播放链 vid=${vid}（详情页被 CF 或被拦，playPath=${playPath || '空'}）；已返回占位线路保证播放按键出现，play 阶段用 vid 即时重试；可配置 AVPLE_FLARESOLVERR_URL`);
    }
    await log('info', `detail 完成 vid=${vid} title=${title} 线路=${playUrls.length} pic=${pic ? '有' : '无'}`);
    return { list: [vod] };
  } catch (e) {
    await log('error', `detail 异常 ${e && e.message || e}`);
    return { list: [] };
  }
}

async function play(params, context) {
  try {
    let playId = firstParam(params, ['playId', 'play_id', 'url', 'id', 'ids', 'videoId', 'vodId']);
    await log('info', `play 入口 playId=${String(playId).slice(0, 80)}`);
    let info = decodePlayId(playId);
    if (!info.url) {
      // playId 只是 vid：尝试即时请求详情页取 play
      const vid = info.vid || normalizeVodId(params);
      if (vid) {
        const html = (await fetchHtml(`${SITE}/video/${encodeURIComponent(vid)}`)).body || '';
        const pp = pageProps(extractNextData(html));
        const inst = pp.instance || {};
        let p = text(inst.play);
        if (!p) {
          const pm = String(html).match(/["'](hls\/[a-zA-Z0-9_-]+\/playlist\.m3u8)["']/);
          if (pm) p = pm[1];
        }
        const urls = buildPlayUrls(p);
        if (urls.length) info.url = urls[0].url;
      }
    }
    if (!info.url) {
      await log('warn', 'play 无法解析播放地址');
      return { url: '', urls: [], parse: 0 };
    }
    const header = JSON.stringify({
      'User-Agent': UA,
      'Referer': `${SITE}/`,
      'Origin': SITE,
    });
    const urls = [{ name: 'AVPLE', url: info.url }];
    await log('info', `play 返回 url=${info.url.slice(0, 100)}`);
    return { url: info.url, urls, flag: 'AVPLE', header, parse: 0 };
  } catch (e) {
    await log('error', `play 异常 ${e && e.message || e}`);
    return { url: '', urls: [], parse: 0 };
  }
}

const EXPORTS = { home, category, detail, search, play };
if (runner && typeof runner.run === 'function') {
  runner.run(EXPORTS);
}
if (require.main === module) {
  global.__SPIDER_EXPORTS__ = EXPORTS;
}

module.exports = EXPORTS;
