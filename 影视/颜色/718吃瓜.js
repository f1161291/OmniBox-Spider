/**
 * @name 718吃瓜
 * @version 1.0.1
 * @description 吃瓜718 (718yule.com)：首页 + 12 分类分页 + 搜索 + 详情（DPlayer 多集）+ 直连 m3u8 播放（parse=0）+ 封面 AES-CTR 解密内联
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/718吃瓜.js

let OmniBox;
try {
  OmniBox = require('omnibox_sdk');
} catch (_) {
  OmniBox = {
    log(level, message) {
      try { process.stderr.write(`[${level}] ${message}\n`); } catch (_) {}
    },
    getCache() { return null; },
    setCache() { return Promise.resolve(); },
  };
}

let runner;
try { runner = require('spider_runner'); } catch (_) { runner = { run() {} }; }

const https = require('https');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');

const SCRIPT_NAME = '718吃瓜';
const DEFAULT_SITE = 'https://www.718yule.com';
const DEFAULT_IMG_BASE = 'https://feer.hclaow.cn';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const ENV_KEYS = ['YULE718_HOST', 'SITE_API', 'YULE718_IMG_BASE', 'YULE718_UA', 'YULE718_TIMEOUT', 'YULE718_CACHE_TTL', 'YULE718_COVER', 'YULE718_COVER_CONCURRENCY', 'YULE718_COVER_TIMEOUT'];

// 分类固定按站点导航顺序（slug -> 名称）
const CATEGORIES = [
  { type_id: 'daily-gossip', type_name: '每日吃瓜' },
  { type_id: 'top-stories', type_name: '热门吃瓜' },
  { type_id: 'contrast-reveal', type_name: '反差婊曝光' },
  { type_id: 'week-top', type_name: '吃瓜TOP榜' },
  { type_id: 'sexbook', type_name: '网黄合集' },
  { type_id: 'AINSFW', type_name: 'AI成人短剧' },
  { type_id: 'internet-celebrities', type_name: '抖音网红瓜' },
  { type_id: 'trending-news', type_name: '社会热瓜' },
  { type_id: 'model-photos', type_name: '微密圈' },
  { type_id: 'fuli', type_name: '福利姬' },
  { type_id: 'celebrity-scandals', type_name: '娱乐吃瓜' },
  { type_id: 'entertainment-news', type_name: '娱乐圈爆料' },
];

let SITE = DEFAULT_SITE;
let IMG_BASE = DEFAULT_IMG_BASE;
let USER_AGENT = DEFAULT_UA;
let REQUEST_TIMEOUT = 12000;
let CACHE_TTL = 120;

function readEnvVars() {
  SITE = String(process.env.YULE718_HOST || process.env.SITE_API || DEFAULT_SITE).trim().replace(/\/+$/, '');
  IMG_BASE = String(process.env.YULE718_IMG_BASE || DEFAULT_IMG_BASE).trim().replace(/\/+$/, '');
  USER_AGENT = String(process.env.YULE718_UA || DEFAULT_UA);
  REQUEST_TIMEOUT = Number(process.env.YULE718_TIMEOUT || 12000) || 12000;
  const t = process.env.YULE718_CACHE_TTL;
  CACHE_TTL = t !== undefined && String(t).trim() !== '' && !Number.isNaN(Number(t)) ? Number(t) : 120;
}
readEnvVars();

// ---------- 封面：图床图片 = 276 字节占位 webp + AES-256-CTR 密文 ----------
const COVER_KEY = Buffer.from('K65xztwG4B3FKcJyHOz/QAWiUE+Nh6k2', 'utf8');
const COVER_IV = Buffer.from('rT/+upBDYhpGn05Q', 'utf8');
const coverMemCache = new Map();

function coverOpts() {
  const mode = String(process.env.YULE718_COVER || 'data').toLowerCase();
  const concurrency = Math.max(1, Math.min(16, parseInt(process.env.YULE718_COVER_CONCURRENCY || '8', 10) || 8));
  const timeout = Math.max(1000, parseInt(process.env.YULE718_COVER_TIMEOUT || '8000', 10) || 8000);
  return { mode: mode, concurrency: concurrency, timeout: timeout };
}

function sniffImageType(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.slice(0, 3).toString('latin1') === 'GIF') return 'image/gif';
  return '';
}

function coverHttpUrl(u) {
  if (!/^https?:\/\//i.test(u)) return u;
  try {
    const x = new URL(u);
    if (/(^|\.)hclaow\.cn$/i.test(x.hostname)) return 'http://' + x.host + x.pathname + x.search;
  } catch (_) {}
  return u;
}

function fetchCover(urlStr, timeout) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const req = client.get({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      headers: {
        'User-Agent': USER_AGENT,
        Referer: SITE + '/',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      timeout: timeout,
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        let next = '';
        try { next = new URL(res.headers.location, u.href).href; } catch (_) {}
        if (!next) return reject(new Error('封面重定向地址无效'));
        return fetchCover(next, timeout).then(resolve, reject);
      }
      if (status !== 200) { res.resume(); return reject(new Error('封面 HTTP ' + status)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => { try { req.destroy(new Error('封面超时')); } catch (_) {} });
    req.on('error', reject);
  });
}

function decryptCoverImage(buf) {
  if (!buf || buf.length < 8) return null;
  if (buf.length > 276) {
    try {
      const d = crypto.createDecipheriv('aes-256-ctr', COVER_KEY, COVER_IV);
      const out = Buffer.concat([d.update(buf.slice(276)), d.final()]);
      if (sniffImageType(out)) return out;
    } catch (_) {}
  }
  if (sniffImageType(buf)) return buf;
  return null;
}

async function resolveCover(url) {
  const u = String(url || '');
  if (!u) return '';
  const opts = coverOpts();
  if (opts.mode === 'off' || opts.mode === 'url') return u;
  if (coverMemCache.has(u)) return coverMemCache.get(u);
  let out = u;
  try {
    const buf = await fetchCover(coverHttpUrl(u), opts.timeout);
    const img = decryptCoverImage(buf);
    if (img) {
      const mime = sniffImageType(img) || 'image/webp';
      out = 'data:' + mime + ';base64,' + img.toString('base64');
    }
  } catch (_) {}
  if (coverMemCache.size > 300) coverMemCache.clear();
  coverMemCache.set(u, out);
  return out;
}

async function resolveCovers(list, method) {
  const opts = coverOpts();
  if (!Array.isArray(list) || !list.length || opts.mode === 'off' || opts.mode === 'url') return list;
  let cursor = 0;
  let fail = 0;
  let ok = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const i = cursor++;
      const it = list[i];
      if (!it || !it.vod_pic) continue;
      const before = it.vod_pic;
      const out = await resolveCover(before);
      it.vod_pic = out;
      if (out && out.indexOf('data:') === 0) ok++;
      else if (out === before) fail++;
    }
  };
  const n = Math.min(opts.concurrency, list.length);
  const tasks = [];
  for (let i = 0; i < n; i++) tasks.push(worker());
  await Promise.all(tasks);
  await log('info', method, '封面内联 ok=' + ok + ' 未解密=' + fail + ' 总=' + list.length);
  return list;
}

async function log(level, method, message) {
  const line = `[${SCRIPT_NAME}][${method}] ${message}`;
  try { process.stderr.write(line + '\n'); } catch (_) {}
  try {
    if (OmniBox && typeof OmniBox.log === 'function') await OmniBox.log(level, line);
  } catch (_) {}
}

let envLoaded = false;
async function ensureHostEnv() {
  if (envLoaded) return;
  envLoaded = true;
  try {
    if (!OmniBox || typeof OmniBox.getEnv !== 'function') return;
    const picked = [];
    for (const k of ENV_KEYS) {
      const cur = process.env[k];
      if (cur !== undefined && String(cur).trim() !== '') continue;
      let v = '';
      try { v = await OmniBox.getEnv(k); } catch (_) { v = ''; }
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        process.env[k] = String(v).trim();
        picked.push(k);
      }
    }
    if (picked.length) readEnvVars();
    await log('info', 'env', `站点=${SITE} 图床=${IMG_BASE} 已从宿主读取=${picked.join(',') || '-'}`);
  } catch (_) {}
}

// ---------- 工具 ----------
function md5Hex(s) {
  try { return crypto.createHash('md5').update(String(s)).digest('hex'); } catch (_) { return String(s).slice(0, 64); }
}

function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch (_) { return ''; }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch (_) { return ''; }
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripTags(s) {
  return decodeEntities(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function imageUrl(p) {
  let s = String(p == null ? '' : p).trim();
  if (!s) return '';
  s = decodeEntities(s).replace(/\\\//g, '/');
  if (s.startsWith('//')) return 'https:' + s;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (/(^|\.)718yule\.com$/i.test(u.hostname)) return IMG_BASE + u.pathname;
    } catch (_) {}
    return s;
  }
  if (s.startsWith('/')) return IMG_BASE + s;
  return IMG_BASE + '/' + s;
}

// ---------- HTTP ----------
function rawRequest(urlStr, redirectCount) {
  const hops = redirectCount || 0;
  return new Promise((resolve, reject) => {
    if (hops > 5) return reject(new Error('重定向次数过多: ' + urlStr));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    let settled = false;
    const done = (fn, val) => { if (!settled) { settled = true; fn(val); } };
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Referer: SITE + '/',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
        Connection: 'close',
      },
      timeout: REQUEST_TIMEOUT,
    }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].indexOf(status) >= 0 && res.headers.location) {
        res.resume();
        let next = '';
        try { next = new URL(res.headers.location, u.href).href; } catch (_) { next = ''; }
        if (!next) return done(reject, new Error('重定向地址无效 (' + status + '): ' + urlStr));
        req.destroy();
        return rawRequest(next, hops + 1).then((r) => done(resolve, r), (e) => done(reject, e));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        const finish = (text) => done(resolve, { statusCode: status, headers: res.headers, body: text });
        if (enc === 'gzip') {
          zlib.gunzip(raw, (e, out) => finish((e ? raw : out).toString('utf8')));
        } else if (enc === 'deflate') {
          zlib.inflate(raw, (e, out) => finish((e ? raw : out).toString('utf8')));
        } else if (enc === 'br') {
          zlib.brotliDecompress(raw, (e, out) => finish((e ? raw : out).toString('utf8')));
        } else {
          finish(raw.toString('utf8'));
        }
      });
      res.on('error', (e) => done(reject, e));
    });
    req.on('timeout', () => { done(reject, new Error('请求超时 (' + REQUEST_TIMEOUT + 'ms): ' + urlStr)); req.destroy(); });
    req.on('error', (e) => done(reject, e));
    req.end();
  });
}

const pageMemCache = new Map();

async function fetchHtml(pathOrUrl, opts) {
  const options = opts || {};
  const method = options.method || 'http';
  const raw = String(pathOrUrl || '/');
  const full = /^https?:\/\//i.test(raw) ? raw : SITE + (raw.charAt(0) === '/' ? raw : '/' + raw);
  const ttl = options.noCache ? 0 : CACHE_TTL;
  const ck = '718yule:page:' + md5Hex(full);

  if (ttl > 0) {
    const hit = pageMemCache.get(full);
    if (hit && hit.expires > Date.now()) {
      await log('info', method, '列表缓存命中(内存) ' + full);
      return hit.body;
    }
    try {
      const cached = await OmniBox.getCache(ck);
      if (typeof cached === 'string' && cached.length > 100) {
        pageMemCache.set(full, { body: cached, expires: Date.now() + ttl * 1000 });
        await log('info', method, '列表缓存命中(SDK) ' + full);
        return cached;
      }
    } catch (_) {}
  }

  const res = await rawRequest(full);
  if (res.statusCode !== 200) throw new Error('HTTP ' + res.statusCode + ': ' + full);
  const body = res.body || '';
  if (!body) throw new Error('响应为空: ' + full);

  if (ttl > 0) {
    pageMemCache.set(full, { body, expires: Date.now() + ttl * 1000 });
    try { await OmniBox.setCache(ck, body, ttl); } catch (_) {}
  }
  return body;
}

function parsePageCount(html) {
  let m = String(html || '').match(/class=["'][^"']*page-info[^"']*["'][^>]*>\s*(\d+)\s*\/\s*(\d+)/i);
  if (m) return Math.max(1, parseInt(m[2], 10) || 1);
  m = String(html || '').match(/id=["']pageNum["'][^>]*max=["'](\d+)["']/i);
  if (m) return Math.max(1, parseInt(m[1], 10) || 1);
  return 1;
}

// ---------- 列表解析 ----------
function parseListFromHtml(html, defaultTypeName) {
  const out = [];
  const seen = new Set();
  const text = String(html || '');
  const re = /<article\b[\s\S]*?<\/article>/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const card = m[0];
    if (!/schema\.org\/BlogPosting/i.test(card)) continue;
    const idM = card.match(/\/archives\/(\d+)/i) || card.match(/id=["']post-card-(\d+)["']/i);
    if (!idM) continue;
    const id = idM[1];
    if (seen.has(id)) continue;

    const tM = card.match(/<h2[^>]*post-card-title[^>]*>([\s\S]*?)<\/h2>/i) || card.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    if (!tM) continue;
    const noBadge = tM[1].replace(/<span[^>]*class=["'][^"']*wraps[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, '');
    const title = stripTags(noBadge);
    if (!title) continue;
    seen.add(id);

    let pic = '';
    const pM = card.match(/<meta[^>]*itemprop=["']image["'][^>]*content=["']([^"']+)["']/i)
      || card.match(/<meta[^>]*content=["']([^"']+)["'][^>]*itemprop=["']image["']/i)
      || card.match(/data-pic=["']([^"']+)["']/i);
    if (pM) pic = imageUrl(pM[1]);

    let remarks = '';
    const dM = card.match(/itemprop=["']datePublished["'][^>]*content=["']([^"']+)["']/i)
      || card.match(/content=["']([^"']+)["'][^>]*itemprop=["']datePublished["']/i);
    if (dM) {
      const t = String(dM[1]).trim();
      const d = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
      remarks = d ? d[1] + '-' + d[2] + '-' + d[3] : t.slice(0, 10);
    }

    let typeName = defaultTypeName || '';
    if (!typeName) {
      const secs = [];
      const sRe = /itemprop=["']articleSection["'][^>]*>([\s\S]*?)<\/span>/gi;
      let sm;
      while ((sm = sRe.exec(card)) !== null) {
        const sec = stripTags(sm[1]);
        if (sec) secs.push(sec);
      }
      if (secs.length) typeName = secs[secs.length - 1];
    }

    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic,
      vod_remarks: remarks,
      type_name: typeName || '吃瓜',
    });
  }
  return out;
}

function extractEpisodes(html) {
  const text = String(html || '');
  const titles = [];
  const spanRe = /<span[^>]*class=["'][^"']*index-menu-anchor[^"']*["'][^>]*>/gi;
  let sm;
  while ((sm = spanRe.exec(text)) !== null) {
    const dm = sm[0].match(/data-title=["']([^"']*)["']/i);
    if (dm) titles.push(decodeEntities(dm[1]).trim());
  }

  const urls = [];
  const dpRe = /<div[^>]*class=["'][^"']*\bdplayer\b[^"']*["'][^>]*data-config=(['"])([\s\S]*?)\1/gi;
  let dm2;
  while ((dm2 = dpRe.exec(text)) !== null) {
    const raw = decodeEntities(dm2[2]);
    let url = '';
    try {
      const cfg = JSON.parse(raw);
      const v = (cfg && cfg.video) || {};
      const h = (cfg && cfg.video_h265) || {};
      url = v.url2 || v.url || h.url2 || h.url || '';
    } catch (_) {
      const um = raw.match(/"(?:url2|url)"\s*:\s*"([^"]+)"/);
      if (um) url = um[1];
    }
    if (url) urls.push(String(url).replace(/\\\//g, '/').replace(/\\u0026/gi, '&'));
  }

  if (!urls.length) {
    const seen = new Set();
    const re = /https?:(?:\\\/|\/){2}[^"'\s<>]+?\.m3u8[^"'\s<>]*/gi;
    let mm;
    while ((mm = re.exec(text)) !== null) {
      const u = mm[0].replace(/\\\//g, '/');
      if (!seen.has(u)) { seen.add(u); urls.push(u); }
    }
  }

  const episodes = urls.map((url, i) => {
    let name = '正片';
    if (urls.length > 1) {
      const dt = titles[i] || '';
      if (dt && dt.length <= 20 && !/常见问题|热点|推荐/.test(dt)) name = dt;
      else name = '第' + (i + 1) + '集';
    }
    return { name, playId: url };
  });
  return { urls, titles, episodes };
}

// ---------- handlers ----------
async function home(params, context) {
  const method = 'home';
  try {
    await ensureHostEnv();
    await log('info', method, '开始 from=' + ((context && context.from) || '') + ' 站点=' + SITE);
    const html = await fetchHtml('/', { method });
    const list = parseListFromHtml(html, '');
    await resolveCovers(list, method);
    const pagecount = parsePageCount(html);
    await log('info', method, '完成 list=' + list.length + ' pagecount=' + pagecount + ' class=' + CATEGORIES.length);
    return {
      class: CATEGORIES.map((c) => ({ type_id: c.type_id, type_name: c.type_name })),
      filters: {},
      list,
    };
  } catch (err) {
    await log('error', method, '失败: ' + (err && err.message ? err.message : err));
    return { class: CATEGORIES.map((c) => ({ type_id: c.type_id, type_name: c.type_name })), filters: {}, list: [] };
  }
}

async function category(params, context) {
  const method = 'category';
  const page = Math.max(1, parseInt((params && params.page) || 1, 10) || 1);
  const rawId = String((params && params.categoryId) || '').trim();
  try {
    await ensureHostEnv();
    const filters = (params && params.filters) || {};
    await log('info', method, '开始 categoryId=' + rawId + ' page=' + page + ' filters=' + JSON.stringify(filters));

    let cat = CATEGORIES.find((c) => c.type_id === rawId) || CATEGORIES.find((c) => c.type_name === rawId) || null;
    let slug = cat ? cat.type_id : '';
    let path;
    if (slug) {
      path = page > 1 ? '/category/' + slug + '/' + page + '/' : '/category/' + slug + '/';
    } else if (rawId && rawId !== 'latest' && rawId !== 'all') {
      slug = rawId;
      path = page > 1 ? '/category/' + encodeURIComponent(rawId) + '/' + page + '/' : '/category/' + encodeURIComponent(rawId) + '/';
    } else {
      path = page > 1 ? '/page/' + page + '/' : '/';
    }

    const html = await fetchHtml(path, { method });
    const list = parseListFromHtml(html, (cat && cat.type_name) || '');
    await resolveCovers(list, method);
    const pagecount = Math.max(parsePageCount(html), page);
    await log('info', method, '完成 分类=' + (slug || '(最新)') + ' 第' + page + '页 list=' + list.length + ' pagecount=' + pagecount + ' url=' + path);
    return { page, pagecount, total: pagecount * 30, list };
  } catch (err) {
    await log('error', method, '失败: ' + (err && err.message ? err.message : err));
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function detail(params, context) {
  const method = 'detail';
  const videoId = String((params && (params.videoId || params.vod_id || params.id)) || '').trim();
  if (!/^\d+$/.test(videoId)) {
    await log('warn', method, '非法 videoId=' + videoId);
    return { list: [] };
  }
  try {
    await ensureHostEnv();
    await log('info', method, '开始 videoId=' + videoId);
    const html = await fetchHtml('/archives/' + videoId + '/', { method, noCache: true });

    let title = '';
    const tM = html.match(/<h1[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i)
      || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (tM) title = stripTags(tM[1]);
    if (!title) {
      const og = html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
      if (og) title = decodeEntities(og[1]).trim();
    }
    if (!title) title = '718吃瓜 ' + videoId;

    let pic = '';
    const pM = html.match(/<meta[^>]*itemprop=["']image["'][^>]*content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*itemprop=["']image["']/i);
    if (pM) pic = imageUrl(pM[1]);
    if (pic) pic = (await resolveCover(pic)) || pic;

    let content = '';
    const dM = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
    if (dM) content = decodeEntities(dM[1]).trim();

    let typeName = '';
    let dateStr = '';
    try {
      const ldRe = /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
      let lm;
      while ((lm = ldRe.exec(html)) !== null) {
        let obj = null;
        try { obj = JSON.parse(lm[1].trim()); } catch (_) { continue; }
        if (!obj) continue;
        const graph = Array.isArray(obj['@graph']) ? obj['@graph'] : [obj];
        for (const node of graph) {
          if (!node) continue;
          const t = node['@type'];
          const isArticle = t === 'Article' || t === 'BlogPosting' || t === 'NewsArticle';
          if (isArticle) {
            if (node.articleSection) typeName = String(node.articleSection);
            if (node.datePublished) dateStr = String(node.datePublished);
            if (node.headline && title.indexOf('718吃瓜') === 0) title = String(node.headline);
          }
        }
      }
    } catch (_) {}
    if (!typeName) {
      const sm = html.match(/<meta[^>]*property=["']article:section["'][^>]*content=["']([^"']+)["']/i);
      if (sm) typeName = decodeEntities(sm[1]).trim();
    }
    if (!dateStr) {
      const pm = html.match(/<meta[^>]*property=["']article:published_time["'][^>]*content=["']([^"']+)["']/i)
        || html.match(/itemprop=["']datePublished["'][^>]*content=["']([^"']+)["']/i);
      if (pm) dateStr = String(pm[1]);
    }
    const ym = dateStr.match(/^(\d{4})/);
    const vodYear = ym ? ym[1] : '';

    const ep = extractEpisodes(html);
    const rawEpisodes = ep.episodes;
    const episodes = rawEpisodes.map((e, i) => ({ name: e.name, playId: '718|' + videoId + '|' + i + '|' + e.playId }));
    const vod = {
      vod_id: videoId,
      vod_name: title,
      vod_pic: pic,
      vod_content: content,
      vod_year: vodYear,
      vod_remarks: episodes.length > 1 ? ('共' + episodes.length + '集') : (typeName || ''),
      type_name: typeName || '吃瓜',
      vod_play_sources: episodes.length ? [{ name: '默认播放', episodes }] : [],
    };
    if (episodes.length) {
      vod.vod_play_from = '默认播放';
      vod.vod_play_url = rawEpisodes.map((e) => e.name + '$' + e.playId).join('#');
    }
    await log('info', method, '完成 id=' + videoId + ' eps=' + episodes.length + ' type=' + (typeName || '-') + ' year=' + (vodYear || '-') + ' title=' + title.slice(0, 30));
    return { list: [vod] };
  } catch (err) {
    await log('error', method, '失败: ' + (err && err.message ? err.message : err));
    return { list: [] };
  }
}

async function search(params, context) {
  const method = 'search';
  const keyword = String((params && (params.keyword || params.wd)) || '').trim();
  const page = Math.max(1, parseInt((params && params.page) || 1, 10) || 1);
  if (!keyword) {
    await log('warn', method, 'keyword 为空');
    return { page: 1, pagecount: 0, total: 0, list: [] };
  }
  try {
    await ensureHostEnv();
    await log('info', method, '开始 keyword=' + keyword + ' page=' + page);
    if (page > 1) return { page, pagecount: 1, total: 0, list: [] };
    const html = await fetchHtml('/search/' + encodeURIComponent(keyword) + '/', { method });
    const list = parseListFromHtml(html, '');
    await resolveCovers(list, method);
    const pc = list.length ? parsePageCount(html) : 0;
    await log('info', method, '完成 kw=' + keyword + ' list=' + list.length + ' pagecount=' + pc);
    return { page: 1, pagecount: pc, total: list.length, list };
  } catch (err) {
    await log('error', method, '失败: ' + (err && err.message ? err.message : err));
    return { page: 1, pagecount: 0, total: 0, list: [] };
  }
}

async function play(params, context) {
  const method = 'play';
  const flag = (params && params.flag) || '默认播放';
  try {
    await ensureHostEnv();
    const raw = String((params && (params.playId || params.url || params.id)) || '').trim();
    if (!raw) throw new Error('playId 为空');
    let url = raw;
    if (url.indexOf('$') >= 0 && !/^https?:\/\//i.test(url)) {
      url = url.slice(url.lastIndexOf('$') + 1).trim();
    }
    // 详情里 playId 形如 718|剧集ID|分集序号|原始m3u8：播放时重新拉详情页换取新签名链接（m3u8 的 sign 有时效）
    const enc = url.match(/^718\|(\d+)\|(\d+)\|(https?:\/\/\S+)$/);
    if (enc) {
      const vid = enc[1];
      const idx = parseInt(enc[2], 10) || 0;
      url = enc[3];
      try {
        const html = await fetchHtml('/archives/' + vid + '/', { method, noCache: true });
        const eps = extractEpisodes(html).episodes;
        if (eps[idx] && eps[idx].playId) url = eps[idx].playId;
      } catch (e2) {
        await log('warn', method, '刷新剧集失败，回退嵌入链接: ' + (e2 && e2.message ? e2.message : e2));
      }
    }
    const isDirect = /^https?:\/\//i.test(url) && /\.(m3u8|mp4)(?:$|[?#])/i.test(url);
    const parse = isDirect ? 0 : 1;
    await log('info', method, 'url=' + url.slice(0, 160) + ' parse=' + parse + ' flag=' + flag);
    return { urls: [{ name: '默认播放', url }], flag, parse };
  } catch (err) {
    await log('error', method, '失败: ' + (err && err.message ? err.message : err));
    return { urls: [], flag, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
