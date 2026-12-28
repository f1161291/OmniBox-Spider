/**
 * @name 51视频
 * @version 1.0.0
 * @description 51视频网（51sptv.com）：热门黑料爆料/吃瓜视频聚合。主域被阻断时内置多条国内直连线路（both/line子域/cloudfront）+ 发布页与跳转域自动发现新源站并持久缓存；封面 CDN 为 AES-128-CBC 密文，脚本内解密并内联 data:image（非密文直返）；详情按 DPlayer 分段生成多集（片段 1/2/...），m3u8/ts/AES-key 均 ACAO 全放开，parse:0 不带 header 直连。
 * @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/51视频.js
 *
 * 【环境变量】
 *  SITE_API / SPTV_HOST        手动指定站点源站（最高优先级，如 https://both.hscecwoyj.cc）
 *  SPTV_TIMEOUT                页面请求超时毫秒，默认 10000
 *  SPTV_UA                     自定义 User-Agent
 *  SPTV_COVER                  设为 0 关闭封面解密内联（回退原图床 URL）
 *  SPTV_COVER_TIMEOUT          封面下载超时毫秒，默认 6000
 *  SPTV_COVER_CONCURRENCY      封面并发数，默认 8
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/51视频.js

let OmniBox;
try {
  OmniBox = require('omnibox_sdk');
} catch (_) {
  OmniBox = {
    log() {},
    getCache() { return null; },
    setCache() { return Promise.resolve(); },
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

const USER_AGENT = process.env.SPTV_UA ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const PAGE_TIMEOUT = Number(process.env.SPTV_TIMEOUT || 10000);
const COVER_TIMEOUT = Number(process.env.SPTV_COVER_TIMEOUT || 6000);
const COVER_CONCURRENCY = Number(process.env.SPTV_COVER_CONCURRENCY || 8);
const COVER_ENABLED = String(process.env.SPTV_COVER || '1') !== '0';

// 国内直连实测可用的内容源站（标题/结构为 Mirages 主题 51视频网）
const BUILTIN_ORIGINS = [
  'https://both.hscecwoyj.cc',
  'https://d1mpo7hcskrpu0.cloudfront.net',
  'https://linee2986443.hscecwoyj.cc',
  'https://line6b7d8807.hscecwoyj.cc',
  'https://line16f100ee.hscecwoyj.cc',
  'https://51sptv.com',
];
// 跳转到当前动态源站的跳转域（跟随 302 Location 即拿到最新源站域名）
const JUMP_URLS = ['https://both.iotenjoz.com'];
// 官方发布/落地页（HTML 内公布多条 line* 源站子域名与 cloudfront 源站）
const LANDING_URLS = ['https://clfsxmniz.cc/', 'https://51ship5.com/'];
// GitLab 官方地址发布仓库 README（国内直连可读，防失联兜底）
const README_API = 'https://gitlab.com/api/v4/projects/51sp666%2F51/repository/files/README.md/raw?ref=main';

const ORIGIN_CACHE_KEY = 'sptv:origin:v1';
const ORIGINS_CACHE_KEY = 'sptv:origins:v1';

const CLASSES = [
  { type_id: 'wpcz', type_name: '今日推荐' },
  { type_id: 'lpjp', type_name: '撸片精品' },
  { type_id: 'meiridasai', type_name: '每日大赛' },
  { type_id: 'rdsj', type_name: '吃瓜爆料' },
  { type_id: 'aisj', type_name: 'AI短剧' },
  { type_id: 'pmv', type_name: 'PMV混剪' },
  { type_id: '51yc', type_name: '51原创' },
  { type_id: 'tynd', type_name: '体育男大' },
  { type_id: 'xsxy', type_name: '学生校园' },
  { type_id: 'lljx', type_name: '伦理精选' },
  { type_id: 'smtt', type_name: '色漫天堂' },
  { type_id: 'whhl', type_name: '网红黑料' },
  { type_id: 'ysyl', type_name: '看片娱乐' },
  { type_id: 'cqdb', type_name: '超前点播' },
  { type_id: 'qubk', type_name: '奇趣百科' },
  { type_id: 'dyds', type_name: '短剧影视' },
  { type_id: 'whhj', type_name: '网黄合集' },
  { type_id: 'mxhl', type_name: '明星黑料' },
  { type_id: 'jpav', type_name: '精品AV' },
];

const PLACEHOLDER_RE = /logo\.png|51cg\.png|noneCoverImg|logo_placeholder|placeholder|social-default/i;
const JUNK_TITLE_RE = /最新地址|回家的路|永久|防失联|地址发布|商务|推广|广告|导航|二维码|电报|TG群|安卓|下载APP|APP下载/i;
const AES_PAIRS = [
  ['f5d965df75336270', '97b60394abc2fbe1'],
  ['75336270f5d965df', 'abc2fbe197b60394'],
];

// 防宿主 SDK 序列化字符串日志污染 stdout JSON 协议（对象/数组结果原样放行）
(function installStdoutGuard() {
  try {
    if (process.stdout.__sptvGuard || process.stdout.__omniStdoutGuard) return;
    process.stdout.__sptvGuard = true;
    const origOut = process.stdout.write.bind(process.stdout);
    const origErr = process.stderr.write.bind(process.stderr);
    const state = { inJson: false, pending: '' };
    process.stdout.write = function (chunk, enc, cb) {
      const text = String(chunk == null ? '' : chunk);
      if (state.inJson) {
        state.pending += text;
        try { JSON.parse(state.pending.trim()); state.pending = ''; state.inJson = false; } catch (_) {}
        return origOut(chunk, enc, cb);
      }
      const trimmed = text.trim();
      if (!trimmed) return origOut(chunk, enc, cb);
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed !== null && typeof parsed === 'object') return origOut(chunk, enc, cb);
        try { return origErr(chunk, enc, cb); } catch (_) { return true; }
      } catch (_) {}
      if (/^\{/.test(trimmed) || /^\[\s*(?:\{|\[|"|-?\d|true|false|null)/.test(trimmed)) {
        state.inJson = true;
        state.pending = trimmed;
      }
      return origOut(chunk, enc, cb);
    };
  } catch (_) {}
})();

// ---------------- 日志（写宿主日志面板 + stderr，绝不写 stdout） ----------------
function log(level, msg) {
  const text = `[info][sptv] ${msg}`;
  try { Promise.resolve(OmniBox.log(level, level === 'error' ? text.replace('[info]', '[error]') : text)).catch(() => {}); } catch (_) {}
  try { process.stderr.write(text + '\n'); } catch (_) {}
}
function logI(msg) { log('info', msg); }
function logE(msg) { log('error', msg); }

// ---------------- 缓存（SDK 持久缓存 + 内存兜底） ----------------
const memStore = new Map();
async function sdkGet(key) {
  try {
    const r = await Promise.resolve(OmniBox.getCache(key));
    if (r !== null && r !== undefined && r !== '') {
      return typeof r === 'string' ? JSON.parse(r) : r;
    }
  } catch (_) {}
  return memStore.has(key) ? memStore.get(key) : null;
}
async function sdkSet(key, val, ttl) {
  memStore.set(key, val);
  try { await Promise.resolve(OmniBox.setCache(key, JSON.stringify(val), ttl)); } catch (_) {}
}

let ACTIVE_ORIGIN = normalizeOrigin(process.env.SITE_API || process.env.SPTV_HOST || '');
let EXTRA_ORIGINS = [];
let cacheLoaded = false;
const coverCache = new Map();
const coverInflight = new Map();

function normalizeOrigin(u) {
  const s = String(u || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(s)) return '';
  return s;
}
function originOf(u) {
  try { const x = new URL(u); return `${x.protocol}//${x.host}`; } catch (_) { return ''; }
}
function unique(arr) {
  const seen = new Set();
  const out = [];
  for (const item of arr || []) {
    if (item && !seen.has(item)) { seen.add(item); out.push(item); }
  }
  return out;
}

async function ensureCacheLoaded() {
  if (cacheLoaded) return;
  cacheLoaded = true;
  if (!ACTIVE_ORIGIN) {
    const saved = await sdkGet(ORIGIN_CACHE_KEY);
    if (saved && saved.origin && Date.now() - Number(saved.ts || 0) < 12 * 3600 * 1000) {
      ACTIVE_ORIGIN = normalizeOrigin(saved.origin);
    }
  }
  const list = await sdkGet(ORIGINS_CACHE_KEY);
  if (list && Array.isArray(list.origins) && Date.now() - Number(list.ts || 0) < 7 * 86400 * 1000) {
    EXTRA_ORIGINS = list.origins.map(normalizeOrigin).filter(Boolean);
  }
}

async function saveOrigin() {
  if (!ACTIVE_ORIGIN) return;
  sdkSet(ORIGIN_CACHE_KEY, { origin: ACTIVE_ORIGIN, ts: Date.now() }, 12 * 3600);
  sdkSet(ORIGINS_CACHE_KEY, { origins: unique(EXTRA_ORIGINS).slice(0, 30), ts: Date.now() }, 7 * 86400);
}

// ---------------- 原生 HTTP 请求（支持 3xx、压缩、二进制、maxRedirects=0） ----------------
function httpGet(urlStr, opts = {}) {
  const timeout = opts.timeout || PAGE_TIMEOUT;
  const maxRedirects = opts.maxRedirects === undefined ? 5 : opts.maxRedirects;
  return new Promise((resolve, reject) => {
    const step = (curUrl, left, method) => {
      let u;
      try { u = new URL(curUrl); } catch (e) { reject(new Error('invalid url: ' + curUrl)); return; }
      const lib = u.protocol === 'http:' ? http : https;
      const headers = Object.assign({
        'User-Agent': USER_AGENT,
        'Accept': opts.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        'Connection': 'close',
      }, opts.headers || {});
      const req = lib.request({
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + u.search,
        method: method || opts.method || 'GET',
        headers,
        rejectUnauthorized: false,
        servername: u.hostname,
        timeout,
      }, (res) => {
        const code = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(code) && res.headers.location && left > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, curUrl).toString();
          step(nextUrl, left - 1, code === 303 ? 'GET' : method);
          return;
        }
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => {
          let buf = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          try {
            if (enc.includes('br')) buf = zlib.brotliDecompressSync(buf);
            else if (enc.includes('gzip')) buf = zlib.gunzipSync(buf);
            else if (enc.includes('deflate')) buf = zlib.inflateSync(buf);
          } catch (_) {}
          resolve({ statusCode: code, headers: res.headers, body: buf, text: buf.toString('utf8'), finalUrl: curUrl });
        });
      });
      req.on('timeout', () => req.destroy(new Error('timeout after ' + timeout + 'ms')));
      req.on('error', reject);
      req.end();
    };
    step(urlStr, maxRedirects, opts.method || 'GET');
  });
}

// 判断是否为 51视频网 Mirages 主题页面（排除落地页/广告跳转页/AI站等）
function isSiteHtml(html) {
  if (!html || html.length < 3000) return false;
  return html.includes('/usr/plugins/tbxw/') || html.includes('/usr/themes/Mirages/') || html.includes('id="post-card-');
}

function candidateOrigins() {
  const list = [];
  const envOrigin = normalizeOrigin(process.env.SITE_API || process.env.SPTV_HOST || '');
  if (envOrigin) list.push(envOrigin);
  if (ACTIVE_ORIGIN) list.push(ACTIVE_ORIGIN);
  list.push(...EXTRA_ORIGINS);
  list.push(...BUILTIN_ORIGINS.map(normalizeOrigin));
  return unique(list);
}

async function rememberOrigin(origin) {
  origin = normalizeOrigin(origin);
  if (!origin) return;
  if (!EXTRA_ORIGINS.includes(origin)) {
    EXTRA_ORIGINS.unshift(origin);
    EXTRA_ORIGINS = unique(EXTRA_ORIGINS).slice(0, 30);
  }
  if (ACTIVE_ORIGIN !== origin) {
    ACTIVE_ORIGIN = origin;
    await saveOrigin();
    logI(`当前源站切换为 ${origin}`);
  } else {
    saveOrigin();
  }
}

// 从跳转域 / 发布页 / GitLab README 发现新的源站并验证可用性
let discovering = null;
async function discoverOrigins() {
  if (discovering) return discovering;
  discovering = (async () => {
    const t0 = Date.now();
    const found = [];
    // 1. 跳转域 Location（不下载落地页正文，maxRedirects=0）
    const jumpProbes = JUMP_URLS.map(async (ju) => {
      try {
        const r = await httpGet(ju, { maxRedirects: 0, timeout: 8000 });
        const loc = r.headers.location;
        if (loc) {
          const o = originOf(new URL(loc, ju).toString());
          if (o) found.push({ origin: o, verified: false });
        }
      } catch (e) { logI(`跳转域探测失败 ${ju}: ${e.message}`); }
    });
    // 2. 发布落地页提取线路子域名与 cloudfront 源站，并顺手追一层发布页链接
    const landingSet = new Set(LANDING_URLS);
    try {
      const rg = await httpGet(README_API, { timeout: 10000 });
      if (rg.statusCode === 200) {
        const urls = rg.text.match(/https?:\/\/[a-zA-Z0-9.-]+/g) || [];
        for (const u of urls) {
          if (/gitlab|telegram|t\.me|github|w3\.org/i.test(u)) continue;
          landingSet.add(u.endsWith('/') ? u : u + '/');
        }
      }
    } catch (e) { logI(`GitLab README 获取失败: ${e.message}`); }

    await Promise.all(jumpProbes);
    const landings = Array.from(landingSet).slice(0, 8);
    const nestedLanding = new Set();
    await Promise.all(landings.map(async (lu) => {
      try {
        const r = await httpGet(lu, { timeout: 12000 });
        if (r.statusCode !== 200) return;
        const originsInPage = r.text.match(/https?:\/\/(?:line[a-z0-9-]+\.)?[a-z0-9-]+\.cloudfront\.net/gi) || [];
        for (const o of originsInPage) found.push({ origin: normalizeOrigin(o), verified: false });
        const subs = r.text.match(/https?:\/\/line[a-z0-9-]+\.[a-z0-9.-]+\.[a-z]{2,}(?:\/)?/gi) || [];
        for (const s of subs) found.push({ origin: normalizeOrigin(s), verified: false });
        // 若该页面本身只是中转落地页（非 Mirages 主题），记录其中的发布页链接再展开一层
        if (!isSiteHtml(r.text)) {
          const links = r.text.match(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[a-zA-Z0-9._-]+)?\/?/gi) || [];
          for (const lk of links) {
            if (/clfsxmniz|51ship|w3\.org|cloudfront|telegram|t\.me|gitlab|font/i.test(lk)) continue;
            nestedLanding.add(lk.endsWith('/') ? lk : lk + '/');
          }
        }
      } catch (e) { logI(`发布页读取失败 ${lu}: ${e.message}`); }
    }));
    await Promise.all(Array.from(nestedLanding).slice(0, 6).map(async (lu) => {
      try {
        const r = await httpGet(lu, { timeout: 10000 });
        if (r.statusCode !== 200) return;
        const subs = r.text.match(/https?:\/\/(?:line[a-z0-9-]+\.)?[a-z0-9-]+\.[a-z0-9-]+\.cc/gi) || [];
        for (const s of subs) found.push({ origin: normalizeOrigin(s), verified: false });
      } catch (_) {}
    }));

    const candidates = unique(found.map((f) => f.origin).filter(Boolean))
      .filter((o) => !/51sptv\.com|clfsxmniz\.cc|51ship5\.com/i.test(o));
    logI(`发现阶段收集候选源站 ${candidates.length} 个，开始并发验证...`);

    const valid = [];
    let cursor = 0;
    const workers = Array.from({ length: 6 }, async () => {
      while (cursor < candidates.length) {
        const o = candidates[cursor++];
        try {
          const r = await httpGet(o + '/', { timeout: 9000 });
          if (r.statusCode === 200 && isSiteHtml(r.text)) {
            const finalO = originOf(r.finalUrl) || o;
            if (isSiteHtml(r.text)) valid.push(finalO);
          }
        } catch (_) {}
      }
    });
    await Promise.all(workers);
    const merged = unique(valid);
    if (merged.length) {
      EXTRA_ORIGINS = unique(merged.concat(EXTRA_ORIGINS)).slice(0, 30);
      await rememberOrigin(merged[0]);
      logI(`发现并验证可用新源站 ${merged.length} 个：${merged.slice(0, 4).join(', ')}（耗时 ${Date.now() - t0}ms）`);
    } else {
      logE(`自动发现未找到可用新源站（耗时 ${Date.now() - t0}ms）`);
    }
  })().finally(() => { discovering = null; });
  return discovering;
}

async function fetchSiteHtml(pathOrUrl, opts = {}) {
  await ensureCacheLoaded();
  let path = pathOrUrl;
  if (/^https?:\/\//i.test(pathOrUrl)) {
    const u = new URL(pathOrUrl);
    path = u.pathname + u.search;
  }
  if (!path.startsWith('/')) path = '/' + path;

  const tried = new Set();
  const fetchWithOrigin = async (origin) => {
    const key = origin + path;
    if (tried.has(key)) return null;
    tried.add(key);
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await httpGet(origin + path, { timeout: opts.timeout || PAGE_TIMEOUT, maxRedirects: 5 });
        if (r.statusCode === 404) return { notFound: true, statusCode: 404, origin };
        if (r.statusCode >= 200 && r.statusCode < 300 && isSiteHtml(r.text)) {
          const finalO = originOf(r.finalUrl) || origin;
          await rememberOrigin(finalO);
          return { text: r.text, origin: finalO, finalUrl: r.finalUrl };
        }
        lastErr = new Error(`HTTP ${r.statusCode} 或非本站页面(len=${r.text.length})`);
        if (r.statusCode >= 400 && r.statusCode < 500) break;
      } catch (e) {
        lastErr = e;
        if (attempt === 0) await new Promise((res) => setTimeout(res, 250));
      }
    }
    logI(`源站 ${origin} 请求失败(${path}): ${lastErr ? lastErr.message : '未知错误'}`);
    return null;
  };

  const origins = candidateOrigins();
  // 先用内置列表最多尝试 6 个源站
  for (const origin of origins.slice(0, 6)) {
    const r = await fetchWithOrigin(origin);
    if (r && (r.notFound || r.text)) return r;
  }

  // 全部失败 → 触发防失联自动发现
  logI(`内置/缓存源站均不可用，启动自动发现 (${path})...`);
  await discoverOrigins();
  for (const origin of candidateOrigins()) {
    if (tried.has(origin + path) && ACTIVE_ORIGIN !== origin) {
      // 新发现的 origin 不在 tried 里才会重试；把刚验证通过的新源站排在最前
    }
    const r = await fetchWithOrigin(origin);
    if (r && (r.notFound || r.text)) return r;
  }
  throw new Error(`所有可用源站请求失败: ${path}`);
}

// ---------------- HTML 工具 ----------------
function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}
function cleanText(html) {
  return decodeEntities(String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
function absUrl(u, origin) {
  if (!u) return '';
  u = decodeEntities(u).trim();
  if (!u || /^data:/i.test(u)) return '';
  if (u.startsWith('//')) return 'https:' + u;
  if (u.startsWith('/')) return origin + u;
  return u;
}

// ---------------- 列表解析 ----------------
function parseList(html, origin) {
  const out = [];
  const seen = new Set();
  let blocks = html.match(/<article\b[\s\S]*?<\/article>/gi) || [];
  if (!blocks.length) {
    blocks = html.split(/<div class="post-card"/).slice(1).map((s) => '<div class="post-card"' + s.slice(0, 3000));
  }
  for (const block of blocks) {
    if (/post-card-ads/.test(block)) continue;
    const linkM = block.match(/href=["'][^"']*\/archives\/(\d+)\/?["']/);
    if (!linkM) continue;
    const id = linkM[1];
    if (seen.has(id)) continue;
    seen.add(id);

    let name = '';
    const h2 = block.match(/<h2[^>]*class=["'][^"']*post-card-title[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i);
    if (h2) {
      name = cleanText(h2[1].replace(/<div\b[\s\S]*?<\/div>/gi, ''));
      if (!name) name = cleanText(h2[1]);
    }
    if (!name) {
      const alt = block.match(/\balt=["']([^"']+)["']/i) || block.match(/\btitle=["']([^"']+)["']/i);
      name = alt ? cleanText(alt[1]) : '';
    }
    name = name.replace(/\s*热搜\s*HOT\s*$/i, '').replace(/\s+HOT\s*$/i, '').trim();
    if (!name) continue;

    let pic = '';
    const zImg = block.match(/z-image-loader-url=["']([^"']+)["']/i);
    const metaImg = block.match(/itemprop=["']image["'][^>]*content=["']([^"']+)["']/i);
    const rawPic = (zImg && zImg[1]) || (metaImg && metaImg[1]) || '';
    const candidatePic = absUrl(rawPic, origin);
    if (candidatePic && !PLACEHOLDER_RE.test(candidatePic)) pic = candidatePic.replace(/^http:\/\//i, 'https://');

    let remarks = '';
    const dm = block.match(/(\d{4}年\d{1,2}月\d{1,2}日|\d{4}-\d{2}-\d{2})/);
    if (dm) remarks = dm[1];
    const cm = block.match(/(\d+(?:\.\d+)?[万w]?)\s*(?:次浏览|浏览|播放)/);
    if (cm && !remarks) remarks = cm[0];

    out.push({
      vod_id: id,
      vod_name: name,
      vod_pic: pic,
      vod_remarks: remarks,
      vod_total: 0,
      type_id: '',
    });
  }
  return out;
}

function parsePageCount(html, curPage, listLen) {
  const m = html.match(/class=["'][^"']*page-info[^"']*["'][^>]*data-total=["'](\d+)["']/)
    || html.match(/data-total=["'](\d+)["'][^>]*class=["'][^"']*page-info/);
  if (m) {
    const pc = Number(m[1]);
    if (Number.isFinite(pc) && pc > 0) return pc;
  }
  if (html.includes('id="nextBtn"') && listLen > 0) return Math.max(curPage + 1, 2);
  return listLen > 0 ? curPage : 0;
}

// ---------------- 封面 AES 解密与内联 ----------------
function sniffImageType(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function tryDecryptImage(buf) {
  const direct = sniffImageType(buf);
  if (direct) return { buf, mime: direct };
  for (const [key, iv] of AES_PAIRS) {
    for (const mode of ['cbc', 'cbc-nopad', 'ecb']) {
      try {
        let cipher;
        const k = Buffer.from(key, 'utf8');
        if (mode === 'ecb') cipher = crypto.createDecipheriv('aes-128-ecb', k, null);
        else cipher = crypto.createDecipheriv('aes-128-cbc', k, Buffer.from(iv, 'utf8'));
        if (mode === 'cbc-nopad') cipher.setAutoPadding(false);
        const dec = Buffer.concat([cipher.update(buf), cipher.final()]);
        const mime = sniffImageType(dec);
        if (mime) {
          let out = dec;
          if (mode === 'cbc-nopad') {
            const pad = out[out.length - 1];
            if (pad > 0 && pad <= 16) out = out.subarray(0, out.length - pad);
          }
          return { buf: out, mime };
        }
      } catch (_) {}
    }
  }
  return null;
}

async function fetchCoverDataUrl(picUrl) {
  if (!picUrl) return '';
  const cacheKey = crypto.createHash('md5').update(picUrl).digest('hex');
  if (coverCache.has(cacheKey)) return coverCache.get(cacheKey);
  if (coverInflight.has(cacheKey)) return coverInflight.get(cacheKey);

  const job = (async () => {
    let result = picUrl;
    try {
      const r = await httpGet(picUrl, {
        timeout: COVER_TIMEOUT,
        maxRedirects: 4,
        accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        headers: { Referer: (ACTIVE_ORIGIN || 'https://both.hscecwoyj.cc') + '/' },
      });
      if (r.statusCode === 200 && r.body && r.body.length > 64) {
        const dec = tryDecryptImage(r.body);
        if (dec && dec.buf && dec.buf.length > 64) {
          result = `data:${dec.mime};base64,${dec.buf.toString('base64')}`;
        } else {
          logI(`封面解密未命中魔数 (${r.body.length}B): ${picUrl.slice(0, 80)}`);
        }
      }
    } catch (e) {
      logI(`封面拉取失败 ${picUrl.slice(0, 80)}: ${e.message}`);
    }
    coverCache.set(cacheKey, result);
    if (coverCache.size > 400) {
      const firstKey = coverCache.keys().next().value;
      coverCache.delete(firstKey);
    }
    return result;
  })().finally(() => coverInflight.delete(cacheKey));

  coverInflight.set(cacheKey, job);
  return job;
}

async function resolveCovers(list) {
  if (!COVER_ENABLED || !Array.isArray(list) || !list.length) return list || [];
  const queue = list.filter((it) => it.vod_pic);
  let idx = 0;
  const workers = Array.from({ length: Math.min(COVER_CONCURRENCY, queue.length) || 1 }, async () => {
    while (idx < queue.length) {
      const item = queue[idx++];
      item.vod_pic = await fetchCoverDataUrl(item.vod_pic);
    }
  });
  await Promise.all(workers);
  return list;
}

// ---------------- DPlayer 分段解析 ----------------
function extractDplayerSegments(html, vodName) {
  const tagRe = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bdplayer\b[^"']*["'][^>]*>/gi;
  const segs = [];
  const nameCount = new Map();
  let lastHeading = '';
  const addrEnd = html.indexOf('detail-address-panel');
  let prevEnd = addrEnd >= 0 ? html.indexOf('</section>', addrEnd) : 0;
  if (prevEnd > 0) prevEnd += 10;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const tag = m[0];
    const start = m.index;
    const gapHtml = html.slice(Math.max(prevEnd, 0), start);
    prevEnd = tagRe.lastIndex;

    const cfgMatch = tag.match(/\bdata-config\s*=\s*'([^']*)'/) || tag.match(/\bdata-config\s*=\s*"([^"]*)"/);
    if (!cfgMatch) continue;
    let cfg = null;
    try { cfg = JSON.parse(decodeEntities(cfgMatch[1])); } catch (_) { continue; }
    let videoUrl = '';
    if (cfg && typeof cfg.video === 'string') videoUrl = cfg.video;
    else if (cfg && cfg.video && typeof cfg.video.url === 'string') videoUrl = cfg.video.url;
    if (!videoUrl || !/^https?:\/\//i.test(videoUrl)) continue;

    // 章节标题：取本 dplayer 之前的 h2/h3（过滤公告标题），连续多个播放器共享同一标题并加序号
    const heads = Array.from(gapHtml.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi));
    for (let i = heads.length - 1; i >= 0; i--) {
      const t = cleanText(heads[i][1]).replace(/^#\s*/, '').trim();
      if (!t || t.length > 60) continue;
      if (JUNK_TITLE_RE.test(t)) continue;
      if (vodName && t === vodName) continue;
      lastHeading = t;
      break;
    }
    let segName = lastHeading || `片段${segs.length + 1}`;
    const cnt = (nameCount.get(segName) || 0) + 1;
    nameCount.set(segName, cnt);
    if (cnt > 1) segName = `${segName}（${cnt}）`;
    segs.push({ name: segName, playId: videoUrl, url: videoUrl });
  }
  return segs;
}

function parseVodIntro(html) {
  const m = html.match(/<div\s+class=["'][^"']*post-content[^"']*["'][^>]*>([\s\S]*?)(?:<div\s+class=["'][^"']*(?:post-tags|related|detail-bottom|comment)|<\/article>|<footer)/i);
  let block = m ? m[1] : '';
  block = block
    .replace(/<section\s+class=["'][^"']*detail-address-panel[\s\S]*?<\/section>/gi, '')
    .replace(/<div\b[^>]*class=["'][^"']*dplayer[\s\S]*?<\/div>/gi, '')
    .replace(/<div\b[^>]*data-ssp-container[\s\S]*?<\/div>/gi, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<\/p>|<br\s*\/?>|<\/div>|<\/h[1-6]>/gi, '\n');
  const lines = decodeEntities(block.replace(/<[^>]+>/g, ' '))
    .split('\n')
    .map((s) => s.replace(/[ \t\r]+/g, ' ').trim())
    .filter((s) => s.length >= 6 && !JUNK_TITLE_RE.test(s) && !/点击|复制链接|浏览器打开/.test(s));
  return lines.join('\n').slice(0, 1500);
}

// ---------------- 五大入口 ----------------
async function home(params, context) {
  try {
    logI('home 开始');
    const { text, origin } = await fetchSiteHtml('/');
    const list = await resolveCovers(parseList(text, origin));
    logI(`home 返回 ${list.length} 条（封面 data:image ${list.filter((v) => v.vod_pic.startsWith('data:image')).length} 条）`);
    return { class: CLASSES, filters: {}, list, page: 1, pagecount: 1, total: list.length, limit: list.length, parse: 0, jx: 0 };
  } catch (e) {
    logE(`home 失败: ${e.message}`);
    return { class: CLASSES, filters: {}, list: [], page: 1, pagecount: 0, total: 0, limit: 0, parse: 0, jx: 0 };
  }
}

async function category(params, context) {
  const p = params || {};
  const rawId = String(p.categoryId || p.type_id || p.tid || p.id || 'wpcz').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  const known = CLASSES.find((c) => c.type_id === rawId);
  const slug = known ? known.type_id : (rawId === 'home' ? 'wpcz' : rawId.replace(/[^a-zA-Z0-9_-]/g, '')) || 'wpcz';
  try {
    logI(`category slug=${slug} page=${page}`);
    const path = page > 1 ? `/category/${slug}/${page}/` : `/category/${slug}/`;
    const r = await fetchSiteHtml(path);
    if (r.notFound) return { page, pagecount: Math.max(0, page - 1), total: 0, limit: 0, list: [] };
    const list = await resolveCovers(parseList(r.text, r.origin));
    const pagecount = parsePageCount(r.text, page, list.length);
    const total = pagecount > 0 ? Math.max(list.length, (pagecount - 1) * list.length) : 0;
    logI(`category 返回 ${list.length} 条 pagecount=${pagecount}`);
    return { page, pagecount, total, limit: list.length || 20, list };
  } catch (e) {
    logE(`category 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function search(params, context) {
  const p = params || {};
  const wd = String(p.wd || p.keyword || p.k || '').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (!wd) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    logI(`search wd=${wd} page=${page}`);
    const kw = encodeURIComponent(wd);
    const path = page > 1 ? `/search/${kw}/${page}/` : `/search/${kw}/`;
    const r = await fetchSiteHtml(path);
    if (r.notFound) return { page, pagecount: 0, total: 0, limit: 0, list: [] };
    const list = await resolveCovers(parseList(r.text, r.origin));
    const pagecount = list.length ? parsePageCount(r.text, page, list.length) : 0;
    logI(`search 返回 ${list.length} 条 pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount ? pagecount * list.length : list.length, limit: list.length, list };
  } catch (e) {
    logE(`search 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params, context) {
  const p = params || {};
  let rawId = p.videoId || p.video_id || p.vod_id || p.vodId || p.id || (Array.isArray(p.ids) ? p.ids[0] : p.ids) || '';
  rawId = String(rawId || '').trim();
  const idMatch = rawId.match(/\/archives\/(\d+)/) || rawId.match(/(\d{3,})/);
  const id = idMatch ? idMatch[1] : '';
  if (!id) {
    logE(`detail 缺少有效 videoId: ${JSON.stringify(p)}`);
    return { list: [] };
  }
  try {
    logI(`detail id=${id}`);
    const r = await fetchSiteHtml(`/archives/${id}/`);
    if (r.notFound) return { list: [] };
    const html = r.text;
    const h1 = html.match(/<h1[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const name = h1 ? cleanText(h1[1]) : `视频${id}`;

    // 真实正文首图在 post-content 的 data-xkrkllgl 上；og:image 是 social-default 占位图不可用
    const pcStart = html.indexOf('post-content');
    const pcEnd = html.indexOf('<footer', pcStart >= 0 ? pcStart : 0);
    const pcSlice = pcStart >= 0 ? html.slice(pcStart, pcEnd > pcStart ? pcEnd : pcStart + 120000) : html;
    const dataXImg = pcSlice.match(/data-xkrkllgl=["']([^"']+)["']/i);
    const cardImgs = Array.from(pcSlice.matchAll(/<img\b[^>]*>/gi))
      .map((im) => im[0])
      .filter((t) => !/xqbj-recommand|foot-|avatar|icon-|address-|sc-app|go-app-btn|heart-add|user-shared|comment\.png|refresh\.png/i.test(t));
    let cardZImg = '';
    for (const t of cardImgs) {
      const zm = t.match(/z-image-loader-url=["']([^"']+)["']/i);
      if (zm) { cardZImg = zm[1]; break; }
    }
    const rawPic = (dataXImg && dataXImg[1]) || cardZImg || '';
    const candidatePic = absUrl(rawPic, r.origin);
    if (candidatePic && !PLACEHOLDER_RE.test(candidatePic)) {
      pic = COVER_ENABLED ? await fetchCoverDataUrl(candidatePic.replace(/^http:\/\//i, 'https://')) : candidatePic;
    }

    const episodes = extractDplayerSegments(html, name);
    const dm = html.match(/(\d{4}年\d{1,2}月\d{1,2}日|\d{4}-\d{2}-\d{2})/);
    const year = dm ? dm[1].slice(0, 4) : '';
    const vod = {
      vod_id: id,
      vod_name: name,
      vod_pic: pic,
      vod_remarks: `${episodes.length}段`,
      vod_year: year,
      vod_area: '吃瓜爆料',
      vod_content: parseVodIntro(html),
      vod_play_from: '51视频',
      vod_play_sources: [{ name: '51视频', episodes }],
      vod_play_url: episodes.map((e) => `${e.name}$${e.playId}`).join('#'),
      vod_total: episodes.length,
      vod_status: 1,
      type_id: 'rdsj',
      type_name: '51视频',
    };
    logI(`detail 返回 name=${name.slice(0, 30)} 分段=${episodes.length} 封面=${pic.startsWith('data:image') ? '内联' : (pic ? '外链' : '无')}`);
    return { list: [vod] };
  } catch (e) {
    logE(`detail 失败 id=${id}: ${e.message}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const p = params || {};
  const playId = String(p.playId || p.play_id || p.id || '').trim();
  const flag = p.flag || '51视频';
  logI(`play 开始 playId=${playId.slice(0, 80)}`);
  if (/^https?:\/\//i.test(playId)) {
    // wobiuy CDN 的 m3u8 / ts / AES key 均 ACAO:*，直接 parse:0 不带 header 直连，避开宿主 proxy-play
    return {
      parse: 0,
      jx: 0,
      url: playId,
      urls: [{ name: flag, url: playId }],
      flag,
      header: {},
    };
  }
  return { parse: 1, jx: 1, url: playId, flag, header: {} };
}

const exported = { home, category, detail, search, play };
module.exports = exported;
runner.run(exported);
