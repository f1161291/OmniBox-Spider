// @name 月色视频
// @version 1.0.0
// @author omnibox-spider
// @description 月色视频（ys.xys27kw8.icu）OmniBox 采集源：Flutter Web 客户端 AES-128-CBC 加密接口逆向（响应 key=IV=LqzCOd16vnYhOHTz，封面 .jpg.aes key=yuese!niubia!666 + 前置 IV），首页/分类/搜索/详情/播放五方法；封面解密内联 data:image 并限并发缓存，播放直出签名 m3u8（parse=0）。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/月色视频.js

/**
 * ============================================================================
 * 月色视频（ys.xys27kw8.icu）OmniBox 采集源
 * ============================================================================
 * 实站事实（2026-12-24 真网实测，改代码前先读这段）：
 *  1. 站点是 Flutter Web 应用，API 基址 = 当前站点 origin + "/api/"，
 *     即 https://ys.xys27kw8.icu/api/...；客户端常量 api.yueseglobal.com 返回 9527，不可用。
 *  2. 响应包 {"error":0,"message":"请求成功","content":...}；
 *     当 content.encrypt === 1 时 content.encryptData 为 base64，
 *     AES-128-CBC / PKCS7 / key=IV=Buffer.from('LqzCOd16vnYhOHTz')，解密后为 UTF-8 JSON。
 *     GET 请求无需加密；仅 POST 需按同样密钥加密请求体。
 *  3. 封面 / 截图路径以 .jpg.aes 结尾：AES-128-CBC，key=Buffer.from('yuese!niubia!666')，
 *     IV = 密文前 16 字节，密文从偏移 16 开始；解密后为 JPEG/PNG/WebP。
 *     图床：tp.fdhxwp.com 与 yuese-static-aes.b-cdn.net（index/app_config 的 image_lines 可动态获取）。
 *  4. 主要接口：
 *     videos/classification                              → 分类树
 *     videos/index?page&size&categories&sort              → 分类/最新列表（含 total/last_page/sort_options）
 *     videos/search?keyword&page&size&sort                → 关键词搜索
 *     videos/detail?id&line_idx                           → 详情 + cdn_lines + 签名 m3u8
 *     videos/switch_line?video_id&line_idx                → 刷新签名 m3u8（play 现取，避免签名过期）
 *  5. 播放地址形如 https://<cdn>/hls/.../plist.m3u8?k=...&t=...（含 AES-128 key），
 *     客户端 hls.js 以 xhrSetup:null 直连、无自定义请求头；故 parse=0，header={}。
 *  6. 环境变量：YUESE_HOST（默认站点根，兼容 SITE_API）、YUESE_UA、YUESE_TIMEOUT、
 *     YUESE_CACHE_TTL、YUESE_COVER_INLINE（默认 1）、YUESE_COVER_CONCURRENCY、YUESE_COOKIE、YUESE_DEBUG。
 * ============================================================================
 */

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const crypto = require('crypto');

const PREFIX = '[月色视频]';
const DEFAULT_HOST = 'https://ys.xys27kw8.icu';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const API_AES_KEY = Buffer.from('LqzCOd16vnYhOHTz', 'utf8');
const IMG_AES_KEY = Buffer.from('yuese!niubia!666', 'utf8');
const SORT_KEYS = ['post_date', 'video_viewed', 'duration', 'comments_count', 'favourites_count'];
const DEFAULT_IMAGE_HOSTS = ['tp.fdhxwp.com', 'yuese-static-aes.b-cdn.net'];

function envInt(name, def, min, max) {
  const n = parseInt(String(process.env[name] ?? ''), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}
function envBool(name, def) {
  const v = process.env[name];
  if (v == null || v === '') return def;
  return !/^(0|false|no|off)$/i.test(String(v).trim());
}

function getHost() {
  const raw = (process.env.YUESE_HOST || process.env.SITE_API || '').trim();
  if (!raw || /[?&]ac=/i.test(raw)) return DEFAULT_HOST;
  return raw.replace(/\/+$/, '');
}
const HOST = getHost();
const UA = process.env.YUESE_UA || DEFAULT_UA;
const TIMEOUT = envInt('YUESE_TIMEOUT', 15000, 2000, 60000);
const CACHE_TTL = envInt('YUESE_CACHE_TTL', 120, 0, 3600);
const COVER_INLINE = envBool('YUESE_COVER_INLINE', true);
const COVER_CONCURRENCY = envInt('YUESE_COVER_CONCURRENCY', 5, 1, 16);
const PAGE_SIZE = envInt('YUESE_PAGE_SIZE', 24, 4, 60);
const DEBUG = envBool('YUESE_DEBUG', false);
const COOKIE = (process.env.YUESE_COOKIE || '').trim();

/* ---------------- 日志：stdout 严禁输出 ---------------- */
function logI(msg) {
  const line = `${PREFIX} ${msg}`;
  try { if (typeof OmniBox !== 'undefined' && OmniBox.log) OmniBox.log('info', line); } catch (_) {}
  try { process.stderr.write(line + '\n'); } catch (_) {}
}
function logW(msg) {
  const line = `${PREFIX} ${msg}`;
  try { if (typeof OmniBox !== 'undefined' && OmniBox.log) OmniBox.log('warn', line); } catch (_) {}
  try { process.stderr.write(line + '\n'); } catch (_) {}
}
function logE(msg) {
  const line = `${PREFIX} ${msg}`;
  try { if (typeof OmniBox !== 'undefined' && OmniBox.log) OmniBox.log('error', line); } catch (_) {}
  try { process.stderr.write(line + '\n'); } catch (_) {}
}

function cacheGet(key) {
  try {
    if (typeof OmniBox !== 'undefined' && OmniBox.getCache) return OmniBox.getCache(key);
  } catch (_) {}
  return null;
}
function cacheSet(key, val, ttl) {
  try {
    if (typeof OmniBox !== 'undefined' && OmniBox.setCache) OmniBox.setCache(key, val, ttl);
  } catch (_) {}
}

/* ---------------- 原生网络层（不依赖外部包） ---------------- */
function fetchBuffer(url, opts = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch (e) { return reject(new Error(`非法URL: ${url}`)); }
    const lib = target.protocol === 'http:' ? http : https;
    const headers = Object.assign({
      'User-Agent': UA,
      'Accept': opts.accept || '*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
    }, opts.headers || {});
    if (COOKIE && !headers.Cookie) headers.Cookie = COOKIE;
    const req = lib.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || undefined,
      path: target.pathname + target.search,
      method: opts.method || 'GET',
      headers,
      timeout: opts.timeout || TIMEOUT,
      rejectUnauthorized: false,
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location && (opts.redirects || 0) < 5) {
        res.resume();
        const next = new URL(res.headers.location, target).toString();
        return resolve(fetchBuffer(next, Object.assign({}, opts, { redirects: (opts.redirects || 0) + 1 })));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        try {
          if (enc === 'gzip') buf = zlib.gunzipSync(buf);
          else if (enc === 'deflate') buf = zlib.inflateSync(buf);
          else if (enc === 'br') buf = zlib.brotliDecompressSync(buf);
        } catch (_) {}
        resolve({ status, headers: res.headers, body: buf });
      });
      res.on('error', (e) => reject(e));
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', (e) => reject(e));
    req.end(opts.body || undefined);
  });
}

/* ---------------- 接口响应解密 ---------------- */
function decryptApiContent(content) {
  let cur = content;
  // 部分接口（如 videos/classification）解密后仍是 {"error":0,"content":[...]} 嵌套信封，最多展开两层
  for (let i = 0; i < 3; i++) {
    if (!cur || typeof cur !== 'object') break;
    if (cur.error !== undefined && Number(cur.error) !== 0) {
      throw new Error(`API error=${cur.error} msg=${cur.message || ''}`);
    }
    if (cur.encrypt === 1 && cur.encryptData) {
      const decipher = crypto.createDecipheriv('aes-128-cbc', API_AES_KEY, API_AES_KEY);
      cur = JSON.parse(Buffer.concat([decipher.update(Buffer.from(cur.encryptData, 'base64')), decipher.final()]).toString('utf8'));
      continue;
    }
    if (cur.error !== undefined && Number(cur.error) === 0 && Object.prototype.hasOwnProperty.call(cur, 'content')) {
      cur = cur.content;
      continue;
    }
    break;
  }
  return cur;
}

/** 加密请求体（POST / ENCRYPT=1 时使用，与 Flutter 客户端 bP3 一致） */
function encryptRequestBody(obj) {
  const plain = typeof obj === 'string' ? obj : JSON.stringify(obj || {});
  const cipher = crypto.createCipheriv('aes-128-cbc', API_AES_KEY, API_AES_KEY);
  return { encrypt: 1, encryptData: Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64') };
}

function buildUrl(path, params = {}) {
  const qs = Object.entries(params || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const base = `${HOST}/api/${String(path).replace(/^\/+/, '')}`;
  return qs ? `${base}?${qs}` : base;
}

async function apiGet(path, params = {}, opt = {}) {
  const url = buildUrl(path, params);
  const key = `yuese:v1:${url}`;
  if (!opt.noCache && CACHE_TTL > 0) {
    const hit = cacheGet(key);
    if (hit) return hit;
  }
  const res = await fetchBuffer(url, {
    accept: 'application/json, text/plain, */*',
    headers: { 'Referer': `${HOST}/` },
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status} (${path})`);
  const json = JSON.parse(res.body.toString('utf8'));
  if (json.error !== undefined && Number(json.error) !== 0) {
    throw new Error(`API error=${json.error} msg=${json.message || ''}`);
  }
  const data = decryptApiContent(json.content);
  if (DEBUG) logI(`[api] ${path} -> ${JSON.stringify(data).slice(0, 200)}`);
  if (!opt.noCache && CACHE_TTL > 0) cacheSet(key, data, opt.ttl || CACHE_TTL);
  return data;
}

/* ---------------- 封面 AES 解密 + 内联 data:image ---------------- */
const coverCache = new Map();
const COVER_CACHE_MAX = 400;
let imageHosts = DEFAULT_IMAGE_HOSTS.slice();

function coverSet(url, val) {
  if (coverCache.size >= COVER_CACHE_MAX) {
    const first = coverCache.keys().next().value;
    if (first !== undefined) coverCache.delete(first);
  }
  coverCache.set(url, val);
}
function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}
function decryptImageBytes(buf) {
  const plain = sniffImage(buf);
  if (plain) return { mime: plain, body: buf };
  if (buf.length <= 32) return null;
  try {
    const iv = buf.slice(0, 16);
    const dec = crypto.createDecipheriv('aes-128-cbc', IMG_AES_KEY, iv);
    const out = Buffer.concat([dec.update(buf.slice(16)), dec.final()]);
    const mime = sniffImage(out);
    return mime ? { mime, body: out } : null;
  } catch (_) { return null; }
}
function altImageUrls(url) {
  const out = [url];
  try {
    const u = new URL(url);
    for (const h of imageHosts) {
      if (h && h !== u.hostname) {
        const alt = new URL(url);
        alt.hostname = h;
        out.push(alt.toString());
      }
    }
  } catch (_) {}
  return out;
}
async function resolveCover(url) {
  const u = String(url || '').trim();
  if (!u || !COVER_INLINE || !/^https?:\/\//i.test(u)) return u;
  if (!/\.aes($|\?)/i.test(u)) return u; // 明文图直接返回
  if (coverCache.has(u)) return coverCache.get(u);
  let lastErr = null;
  for (const candidate of altImageUrls(u)) {
    try {
      const res = await fetchBuffer(candidate, {
        accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        headers: { 'Referer': `${HOST}/` },
        timeout: Math.min(TIMEOUT, 8000),
      });
      if (res.status !== 200 || !res.body || !res.body.length) {
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      const decoded = decryptImageBytes(res.body);
      if (!decoded) { lastErr = new Error('无法解密图片'); continue; }
      const dataUri = `data:${decoded.mime};base64,${decoded.body.toString('base64')}`;
      coverSet(u, dataUri);
      return dataUri;
    } catch (e) { lastErr = e; }
  }
  if (lastErr) logW(`封面解密失败 ${u.slice(0, 100)}: ${lastErr.message}`);
  coverSet(u, u);
  return u;
}
async function resolveCovers(list) {
  if (!COVER_INLINE || !Array.isArray(list) || !list.length) return list;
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
  await Promise.all(Array.from({ length: Math.min(COVER_CONCURRENCY, list.length) }, () => worker()));
  return list;
}
async function refreshImageLines() {
  try {
    const cfg = await apiGet('index/app_config', {}, { ttl: 600 });
    const lines = Array.isArray(cfg && cfg.image_lines) ? cfg.image_lines : null;
    if (lines && lines.length) {
      const hosts = lines.map((x) => { try { return new URL(x.url).hostname; } catch (_) { return ''; } }).filter(Boolean);
      if (hosts.length) imageHosts = hosts;
    }
  } catch (_) {}
}

/* ---------------- 数据映射 ---------------- */
function cleanText(s) {
  return String(s == null ? '' : s)
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCharCode(Number(d)); } catch (_) { return ''; } })
    .replace(/\s+/g, ' ')
    .trim();
}
function fmtDuration(sec) {
  const n = Number(sec) || 0;
  if (n <= 0) return '';
  const m = Math.floor(n / 60);
  return m >= 60 ? `${Math.floor(m / 60)}小时${m % 60}分` : `${m}分钟`;
}
function toVod(item) {
  const id = String(item && (item.video_id || item.id) || '').trim();
  const rem = [fmtDuration(item && item.duration), item && item.is_hd ? '高清' : ''].filter(Boolean).join(' · ');
  return {
    vod_id: id,
    vod_name: cleanText(item && item.title),
    vod_pic: String((item && item.video_img) || '').trim(),
    vod_remarks: rem,
    vod_content: cleanText(item && item.description),
    vod_tag: 'video',
  };
}
function pickSort(input) {
  const s = String(input || '').trim();
  return SORT_KEYS.includes(s) ? s : 'post_date';
}
function pickPage(v) {
  const n = parseInt(String(v ?? 1), 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}
function parseLineIdx(v) {
  const n = parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) ? n : -1;
}

/* ---------------- 五方法 ---------------- */
async function home(params, context) {
  try {
    logI('[home] 开始');
    const [clsRes, listRes] = await Promise.allSettled([
      apiGet('videos/classification', {}, { ttl: 600 }),
      apiGet('videos/index', { page: 1, size: PAGE_SIZE, sort: 'post_date' }, { ttl: 60 }),
    ]);
    const classes = [{ type_id: '0', type_name: '全部' }];
    if (clsRes.status === 'fulfilled' && Array.isArray(clsRes.value)) {
      for (const c of clsRes.value) {
        const id = String(c.category_id || '').trim();
        const name = cleanText(c.title);
        if (id && name) classes.push({ type_id: id, type_name: name });
      }
    } else {
      logW(`[home] 分类获取失败: ${clsRes.status === 'rejected' ? clsRes.reason.message : '结构异常'}`);
    }
    const list = listRes.status === 'fulfilled' && listRes.value && Array.isArray(listRes.value.data)
      ? listRes.value.data.map(toVod) : [];
    if (listRes.status === 'rejected') logE(`[home] 列表获取失败: ${listRes.reason.message}`);
    await resolveCovers(list);
    refreshImageLines().catch(() => {});
    logI(`[home] 完成 class=${classes.length} list=${list.length}`);
    return { class: classes, list };
  } catch (e) {
    logE(`[home] 失败: ${e.message}`);
    return { class: [], list: [] };
  }
}

async function category(params, context) {
  const page = pickPage(params && (params.page || params.pg));
  const typeId = String((params && (params.categoryId ?? params.type_id ?? params.t ?? '0')) || '0').trim();
  try {
    const filters = (params && params.filters) || {};
    const sort = pickSort(filters.sort || params.sort);
    const q = { page, size: PAGE_SIZE, sort };
    if (typeId && typeId !== '0') q.categories = typeId;
    logI(`[category] typeId=${typeId} page=${page} sort=${sort}`);
    const data = await apiGet('videos/index', q, { ttl: 60 });
    const list = (Array.isArray(data && data.data) ? data.data : []).map(toVod);
    await resolveCovers(list);
    logI(`[category] 完成 total=${data && data.total} list=${list.length}`);
    return {
      page: Number(data && data.current_page) || page,
      pagecount: Number(data && data.last_page) || 0,
      total: Number(data && data.total) || 0,
      list,
    };
  } catch (e) {
    logE(`[category] 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function search(params, context) {
  const page = pickPage(params && (params.page || params.pg));
  const keyword = String((params && (params.keyword || params.wd || params.key || params.q)) || '').trim();
  if (!keyword) return { page: 1, pagecount: 0, total: 0, list: [] };
  try {
    const filters = (params && params.filters) || {};
    const sort = pickSort(filters.sort || params.sort);
    logI(`[search] keyword=${keyword} page=${page} sort=${sort}`);
    const data = await apiGet('videos/search', { keyword, page, size: PAGE_SIZE, sort }, { ttl: 60 });
    const list = (Array.isArray(data && data.data) ? data.data : []).map(toVod);
    await resolveCovers(list);
    logI(`[search] 完成 total=${data && data.total} list=${list.length}`);
    return {
      page: Number(data && data.current_page) || page,
      pagecount: Number(data && data.last_page) || 0,
      total: Number(data && data.total) || 0,
      list,
    };
  } catch (e) {
    logE(`[search] 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

function buildPlaySources(data, id) {
  const lines = Array.isArray(data && data.cdn_lines) ? data.cdn_lines : [];
  const seen = new Set();
  const sources = [];
  const from = [];
  const url = [];
  for (const line of lines) {
    const idx = parseInt(String((line && line.idx) ?? ''), 10);
    if (!Number.isFinite(idx) || seen.has(idx)) continue;
    if (line.vip_only === 1 || line.locked === 1) continue;
    seen.add(idx);
    const name = cleanText(line.name) || `线路${idx + 1}`;
    const playId = `${id}|${idx}`;
    sources.push({ name, episodes: [{ name: '正片', playId }] });
    from.push(name);
    url.push(`正片$${playId}`);
  }
  if (!sources.length) {
    sources.push({ name: '默认线路', episodes: [{ name: '正片', playId: `${id}|0` }] });
    from.push('默认线路');
    url.push(`正片$${id}|0`);
  }
  return { sources, from: from.join('$$$'), url: url.join('$$$') };
}

async function detail(params, context) {
  const id = String((params && (params.videoId ?? params.vod_id ?? params.id)) || '').trim();
  if (!id) return { list: [] };
  try {
    logI(`[detail] id=${id}`);
    const data = await apiGet('videos/detail', { id }, { ttl: 60 });
    if (!data || !data.video_id) return { list: [] };
    const item = toVod(data);
    const tags = Array.isArray(data.tags) ? data.tags.map((t) => cleanText(t && (t.tag || t.name))).filter(Boolean) : [];
    const cats = Array.isArray(data.categories) ? data.categories.map((t) => cleanText(t && (t.title || t.name))).filter(Boolean) : [];
    const meta = [cleanText(data.category_name), ...cats, ...tags].filter(Boolean).join(' / ');
    item.vod_content = [item.vod_content, meta ? `分类/标签：${meta}` : ''].filter(Boolean).join('\n');
    const ps = buildPlaySources(data, id);
    item.vod_play_sources = ps.sources;
    item.vod_play_from = ps.from;
    item.vod_play_url = ps.url;
    item.vod_pic = await resolveCover(item.vod_pic);
    logI(`[detail] 完成 name=${item.vod_name.slice(0, 40)} sources=${ps.sources.length}`);
    return { list: [item] };
  } catch (e) {
    logE(`[detail] 失败: ${e.message}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const playId = String((params && (params.playId || params.url || params.id)) || '').trim();
  const flag = (params && params.flag) || '月色视频';
  if (!playId) return { url: '', urls: [], flag, header: {}, parse: 0 };
  // 已经是直链（m3u8 / mp4）
  if (/^https?:\/\//i.test(playId) || playId.startsWith('//')) {
    const u = playId.startsWith('//') ? `https:${playId}` : playId;
    return { url: u, urls: [{ name: '正片', url: u }], flag, header: {}, parse: 0 };
  }
  try {
    const [idPart, linePart] = playId.split('|');
    const id = String(idPart || '').trim();
    const lineIdx = parseLineIdx(linePart);
    if (!id || !/^\d+$/.test(id)) throw new Error(`playId 无效: ${playId}`);
    logI(`[play] playId=${playId} lineIdx=${lineIdx}`);
    // 部分视频 detail 不带 cdn_lines 或 line_idx=-1 不可用，按候选线路逐个现取签名地址
    const candidates = [];
    for (const idx of [lineIdx, 0, 1, -1]) {
      if (Number.isFinite(idx) && !candidates.includes(idx)) candidates.push(idx);
    }
    let videoUrl = '';
    let lastErr = null;
    for (const idx of candidates) {
      try {
        const sw = await apiGet('videos/switch_line', { video_id: id, line_idx: idx }, { noCache: true });
        videoUrl = String((sw && sw.video_url) || '').trim();
        if (videoUrl) { logI(`[play] switch_line 命中 line_idx=${idx}`); break; }
      } catch (e) { lastErr = e; }
    }
    if (!videoUrl) {
      try {
        const det = await apiGet('videos/detail', { id, line_idx: candidates[0] }, { noCache: true });
        videoUrl = String((det && det.video_url) || '').trim();
      } catch (e) { lastErr = e; }
    }
    if (!videoUrl) throw new Error(`未获取到播放地址${lastErr ? ': ' + lastErr.message : ''}`);
    // 客户端以 hls.js 默认请求头直连，不附加 Referer/UA 以外的头
    return {
      url: videoUrl,
      urls: [{ name: '正片', url: videoUrl }],
      flag,
      header: {},
      parse: 0,
    };
  } catch (e) {
    logE(`[play] 失败: ${e.message}`);
    return { url: '', urls: [], flag, header: {}, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
if (typeof runner !== 'undefined' && runner && typeof runner.run === 'function') runner.run(module.exports);
else if (typeof OmniBox !== 'undefined' && OmniBox && typeof OmniBox.run === 'function') OmniBox.run(module.exports);
