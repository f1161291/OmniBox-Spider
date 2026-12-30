// @name 每日大赛
// @author 宝宝巴士
// @description 每日大赛（mrds）：WordPress Mirages 主题；分类/搜索/详情/播放；DPlayer data-config 直取 m3u8；图床图片 AES-128-CBC 加密，脚本内解密还原为 data:image；【1.0.6】已移除发布页动态发现，固定访问主站（翻墙直连），内置池 + 健康度轮换兜底；【1.0.7】列表封面适配 2026-12 新卡片（z-bg-loader-url / meta itemprop=image），修复主页封面不显示；【1.0.8】自动解算站点 403 sha256 PoW（mdv cookie 会话复用，跟随跨域跳转携带 Cookie），更新当前落地主域 anyone.ieiibwcb.cc，图床 GIF/upload-images 封面也走 AES 解密内联，play 直链无 header 避免 proxy-play
// @version 1.0.8
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/每日大赛.js
/**
 * ============================================================================
 * 每日大赛（mrds66.com）OmniBox 采集源
 * ============================================================================
 *
 * 【站点事实（2026-11-16 实测）】
 *   程序：WordPress + Mirages 主题（和 51吃瓜.js 同款）
 *   主站：https://www.mrds66.com/             （46KB 首页，60 个 archives 链接）
 *   同构备用主站：https://mrds.com/           （同样 46KB、60 个 archives）
 *   首页列表：/                              （article > a[href=/archives/{id}/] > div.post-card）
 *   分类：/category/{slug}/                  （实测 /category/mrds/ 返回 60 条）
 *   分页：/page/{n}/                        （首页分页，首页可达 2030 页）
 *   归档：/archives.html、/archives/page/{n}/
 *   搜索：/search/{关键词}/                  （★ ?s= 和 /?s= 都会 302，不能用）
 *   详情：/archives/{id}/
 *
 * 【列表卡片结构】
 *   <article itemscope itemtype="...BlogPosting">
 *     <meta itemprop="url mainEntityOfPage" content="/archives/201159/" />
 *     <a href="/archives/201159/">
 *       <div class="post-card" id="post-card-201159">
 *         <div class="blog-background" z-bg-loader-url="https://pic.utukdp.cn/.../xxx.jpeg"></div>
 *         <meta itemprop="image" content="https://pic.utukdp.cn/.../xxx.jpeg">
 *         <h2 class="post-card-title" itemprop="headline">标题 <div class="wrap">热搜 HOT</div></h2>
 *         <div class="post-card-info"><span itemprop="author">赛里木 • </span>
 *           <span itemprop="datePublished" content="2026-11-10T08:30:00+08:00">2026 年 11 月 10 日 • </span>
 *           <span>每日大赛, 必撸大赛</span></div>
 *   ⚠️ 封面不在 <img>：[1.0.6 及以前] 在 loadBannerDirect('URL', ...) 的 JS 参数里；
 *      [2026-12 起] 站点改成 <div class="blog-background" z-bg-loader-url="URL"> + <meta itemprop="image">。
 *
 * 【详情 / 播放】
 *   <div class="dplayer" data-video_id="201869001" data-config='{"...","video":{"url":"https:\/\/hls.ohjzmm.cn\/...\/x.m3u8?auth_key=...&v=3&time=0","type":"hls"}}'>
 *   真实 m3u8 在 data-config 的 JSON 里，含 \u002f / \/ 转义必须还原。
 *   实测 HTTP 200，标准 AES-128 HLS（EXT-X-KEY + crypt.key + seg_*.ts）。
 *   封面：<meta itemprop="image" content="https://pic.gyezbp.cn/.../xxx.jpeg">
 *   ⚠️ 图床图片（pic.gyezbp.cn）是 AES-128-CBC 加密密文（Content-Type:
 *     binary/octet-stream，非标准图片格式），前端用 tbxw/zzz.js 的 decryptImage
 *     解密后再渲染。脚本需用相同密钥解密，输出 data:image/jpeg;base64,...
 *     密钥/IV 来自前端混淆字符码：key=f5d965df75336270, iv=97b60394abc2fbe1
 *     （CBC + Pkcs7）。与 51吃瓜.js 共用同一图床，密钥相同。
 *   标题：<h1>标题</h1>
 *
 * 【域名策略（1.0.6 起固定主站）】
 *   已移除发布页动态发现，固定访问脚本内主站域名（翻墙直连）。
 *   PRIMARY 主域 + MRDS_MIRRORS 自定义 + BUILTIN_HOSTS 内置池 合并轮换；
 *   成功域置顶、连续失败降权、403 冷却，全部不可达时直接轮换报错，不联网拉发布页。
 *
 * 【环境变量】
 *   MRDS_HOST            主站地址，默认 https://anyone.lmxbpwjh.cc
 *   MRDS_MIRRORS         追加备用域名（逗号分隔）
 *   MRDS_COOKIE          站点 cookie
 *   MRDS_UA              自定义 User-Agent
 * ============================================================================
 */

let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) {
  OmniBox = {
    log() {},
    getCache() { return null; },
    setCache() { return Promise.resolve(); },
    deleteCache() { return Promise.resolve(); },
  };
}
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

const https = require('https');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');

// 【封面解密】图床 pic.gyezbp.cn 图片是 AES-128-CBC 加密密文（Content-Type:
// binary/octet-stream），前端 tbxw/zzz.js 的 decryptImage 用固定 key/iv 解密。
// key/iv 来自前端混淆字符码：key=f5d965df75336270, iv=97b60394abc2fbe1（CBC+Pkcs7）。
// 与 51吃瓜.js 共用同一图床，密钥相同。
const COVER_AES_KEY = Buffer.from('f5d965df75336270', 'latin1');
const COVER_AES_IV = Buffer.from('97b60394abc2fbe1', 'latin1');
const COVER_TIMEOUT = (() => {
  const raw = String(process.env.MRDS_COVER_TIMEOUT || '').trim();
  return Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : 8000;
})();
const COVER_CONCURRENCY = (() => {
  const raw = String(process.env.MRDS_COVER_CONCURRENCY || '').trim();
  return Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : 6;
})();
const COVER_DISABLE = process.env.MRDS_COVER_DISABLE === '1';

const PREFIX = '[mrds]';
function logI(m) { try { Promise.resolve(OmniBox.log('info', `${PREFIX} ${m}`)).catch(() => {}); } catch (_) {} }
function logE(m) { try { Promise.resolve(OmniBox.log('error', `${PREFIX} ${m}`)).catch(() => {}); } catch (_) {} }

const UA = process.env.MRDS_UA
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const COOKIE = String(process.env.MRDS_COOKIE || '').trim();
// 固定主站（永久主域，翻墙直连）；可用 MRDS_HOST 覆盖。
const PRIMARY = (process.env.MRDS_HOST || 'https://anyone.ieiibwcb.cc').replace(/\/+$/, '');
/* ---------------- 域名池（只用主域 + 内置池，不再从发布页拉取） ---------------- */
const BUILTIN_HOSTS = String(process.env.MRDS_NO_BUILTIN || '') === '1' ? [] : [
  // 内置固定线路
  'https://anyone.ieiibwcb.cc',   // 2026-12-30 实测当前真实落地主域
  'https://anyone.lmxbpwjh.cc',
  'https://anyone.lfcnpwcz.cc',   // 2026-12 新主域（旧域 301 到这里）
  'https://car.lmxbpwjh.cc',
  'https://brain.lmxbpwjh.cc',
  'https://auto.nhnjuplk.cc',
  'https://arm.nhnjuplk.cc',
  'https://against.nhnjuplk.cc',
  // 旧域保留兜底（当前 SNI 阻断，解封后可自动恢复）
  'https://www.mrds66.com',
  'https://mrds.com',
];
const normHost = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : `https://${String(u || '').trim()}`).replace(/\/+$/, '');
const HOSTS = (() => {
  const extra = String(process.env.MRDS_MIRRORS || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set([PRIMARY, ...extra.map(normHost), ...BUILTIN_HOSTS.map(normHost)]));
})();
let PREFERRED = 0;
const hostHealth = Object.create(null);
const COOLDOWN = (() => {
  const raw = String(process.env.MRDS_ROTATE_COOLDOWN || '').trim();
  const n = raw === '' ? 600 : Number(raw);
  return Math.max(60, Number.isFinite(n) ? n : 600) * 1000;
})();

function buildHostOrder() {
  const now = Date.now();
  return HOSTS.map((host, idx) => {
    const h = hostHealth[host] || {};
    return {
      idx,
      blocked: h.blockAt && (now - h.blockAt) < COOLDOWN ? 1 : 0,
      preferred: idx === PREFERRED ? 0 : 1,
      fails: Number(h.fail || 0),
    };
  }).sort((a, b) => a.blocked - b.blocked || a.preferred - b.preferred || a.fails - b.fails || a.idx - b.idx)
    .map((s) => s.idx);
}
function markHost(host, ok, reason) {
  if (!host) return;
  const h = hostHealth[host] || (hostHealth[host] = { fail: 0, okAt: 0, blockAt: 0 });
  if (ok) { h.fail = 0; h.okAt = Date.now(); h.blockAt = 0; return; }
  h.fail = Number(h.fail || 0) + 1;
  if (/403|拦截|blocked|地区/i.test(String(reason || ''))) h.blockAt = Date.now();
}

/* ---------------- HTTP ---------------- */
function decompress(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  try {
    if (enc.includes('br')) return zlib.brotliDecompressSync(buf);
    if (enc.includes('gzip')) return zlib.gunzipSync(buf);
    if (enc.includes('deflate')) return zlib.inflateSync(buf);
  } catch (_) {}
  return buf;
}

/* ---- Cookie Jar + 403 sha256 PoW（mdv cookie）自动解算 ---- */
const cookieJar = Object.create(null);
const powAnswerCache = new Map(); // key: c:prefix -> n，不同域复用同盐解算结果
const POW_DISABLE = process.env.MRDS_POW === '0';

function mergeSetCookies(headers) {
  const sc = headers && (headers['set-cookie'] || headers['Set-Cookie']);
  if (!sc) return;
  const arr = Array.isArray(sc) ? sc : [sc];
  for (const line of arr) {
    const kv = String(line || '').split(';')[0];
    const eq = kv.indexOf('=');
    if (eq > 0) {
      const k = kv.slice(0, eq).trim();
      const v = kv.slice(eq + 1).trim();
      if (k) cookieJar[k] = v;
    }
  }
}

function cookieHeader() {
  const parts = [];
  if (COOKIE) parts.push(COOKIE.replace(/;+\s*$/, ''));
  for (const [k, v] of Object.entries(cookieJar)) {
    if (k && v !== undefined && v !== '') parts.push(`${k}=${v}`);
  }
  return parts.filter(Boolean).join('; ');
}

function isPowChallenge(text) {
  const s = String(text || '');
  return s.includes('var sha256') || (s.includes('mdv=') && s.includes('createHash') || (s.includes('mdv=') && s.includes('sha256(')));
}

function solvePowCookie(challengeHtml) {
  if (POW_DISABLE) return false;
  const t = String(challengeHtml || '');
  const cm = t.match(/\bvar\s+c\s*=\s*["']([0-9a-fA-F]+)["']/) || t.match(/\bc\s*=\s*["']([0-9a-fA-F]{12,})["']/);
  if (!cm) return false;
  const c = cm[1];
  const dm = t.match(/slice\(0,\s*(\d+)\)\s*={2,3}\s*["']([0-9a-f]+)["']/i);
  const prefix = dm ? dm[2] : '000';
  const cacheKey = `${c}:${prefix}`;
  let n = powAnswerCache.get(cacheKey);
  if (n === undefined) {
    const t0 = Date.now();
    const limit = 50000000;
    n = -1;
    for (let i = 0; i < limit; i++) {
      const hex = crypto.createHash('sha256').update(`${c}:${i}`).digest('hex');
      if (hex.startsWith(prefix)) { n = i; break; }
    }
    if (n < 0) { logE(`PoW 未解出 c=${c.slice(0, 8)}`); return false; }
    powAnswerCache.set(cacheKey, n);
    logI(`PoW 已解出 mdv=${n}（耗时 ${Date.now() - t0}ms）`);
  }
  cookieJar.mdv = String(n);
  return true;
}

function nodeRequest(urlStr, options = {}, redirects = 0, powRetried = false) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('重定向过多'));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const hdrs = Object.assign({
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': `${u.origin}/`,
    }, options.headers || {});
    const ck = cookieHeader();
    if (ck) hdrs.Cookie = ck;
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: options.method || 'GET',
      headers: hdrs,
      timeout: options.timeout || 20000,
      rejectUnauthorized: false,
    }, (res) => {
      mergeSetCookies(res.headers);
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, u.href).href;
        return nodeRequest(nextUrl, options, redirects + 1, false)
          .then(resolve).catch(reject);
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const text = decompress(raw, res.headers['content-encoding']).toString('utf-8');
        if (res.statusCode === 403 && isPowChallenge(text) && !powRetried && solvePowCookie(text)) {
          return nodeRequest(urlStr, options, redirects, true).then(resolve).catch(reject);
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: text,
          finalUrl: u.href,
        });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('请求超时')); });
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function httpGet(url, options = {}) {
  try {
    const r = await nodeRequest(url, options);
    if (r.statusCode === 403 && isPowChallenge(r.body)) {
      // 极端兜底：原生通道未触发 PoW 时尝试再走一次
      solvePowCookie(r.body);
      return nodeRequest(url, options);
    }
    return r;
  } catch (e) {
    logI(`直连失败，转 SDK: ${e.message}`);
  }
  try {
    if (OmniBox && typeof OmniBox.request === 'function') {
      const ck = cookieHeader();
      const r = await OmniBox.request(url, {
        method: 'GET',
        headers: Object.assign({
          'User-Agent': UA,
          'Accept-Language': 'zh-CN,zh;q=0.9',
        }, ck ? { Cookie: ck } : {}, options.headers || {}),
        timeout: options.timeout || 20000,
      });
      const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body || '');
      if (r.headers) mergeSetCookies(r.headers);
      if (r.statusCode === 403 && isPowChallenge(body) && solvePowCookie(body)) {
        return nodeRequest(url, options);
      }
      return { statusCode: Number(r.statusCode) || 200, body, headers: r.headers || {}, finalUrl: url };
    }
  } catch (e) { logI(`SDK 请求失败: ${e.message}`); }
  return { statusCode: 0, body: '', finalUrl: url };
}

/* ---------------- 带轮换的抓取 ---------------- */
async function fetchHtml(urlOrPath, options = {}) {
  const isFull = /^https?:\/\//i.test(urlOrPath);
  const path = isFull ? new URL(urlOrPath).pathname + new URL(urlOrPath).search : urlOrPath;

  const tryAll = async () => {
    for (const idx of buildHostOrder()) {
      const host = HOSTS[idx];
      const url = host + path;
      try {
        logI(`拉取 ${url}`);
        const r = await httpGet(url, options);
        const body = String(r.body || '');
        if (r.statusCode === 404) return { body: '', host, statusCode: 404 };
        if (r.statusCode >= 200 && r.statusCode < 300 && body.length >= 200 && !isPowChallenge(body)) {
          markHost(host, true);
          PREFERRED = idx;
          let outHost = host;
          try {
            if (r.finalUrl) {
              const fo = new URL(r.finalUrl).origin;
              outHost = fo;
              const fi = HOSTS.indexOf(fo);
              if (fi >= 0) PREFERRED = fi;
            }
          } catch (_) {}
          return { body, host: outHost, statusCode: r.statusCode };
        }
        markHost(host, false, `HTTP ${r.statusCode}`);
      } catch (e) {
        markHost(host, false, e.message);
        logI(`${host} 请求异常: ${e.message}`);
      }
    }
    return null;
  };

  const hit = await tryAll();
  if (hit) return hit;

  logE('所有候选域名均不可达（固定主站池）');
  return { body: '', host: HOSTS[PREFERRED] || PRIMARY, statusCode: 0 };
}

/* ---------------- 封面解密（图床 AES-128-CBC 密文） ---------------- */
/** 二进制抓取：保留原始 Buffer（不能 toString utf8），带重定向与解压 */
function fetchBinary(urlStr, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 4) return reject(new Error(`封面重定向过多: ${urlStr}`));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': UA,
        Referer: `${u.origin}/`,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
      },
      timeout: COVER_TIMEOUT,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(fetchBinary(new URL(res.headers.location, u.href).href, redirectCount + 1));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const enc = (res.headers['content-encoding'] || '').toLowerCase();
        const finish = (buf) => resolve({ statusCode: res.statusCode || 200, body: buf });
        if (enc === 'gzip') zlib.gunzip(raw, (e, x) => finish(e ? raw : x));
        else if (enc === 'deflate') zlib.inflate(raw, (e, x) => finish(e ? raw : x));
        else if (enc === 'br') zlib.brotliDecompress(raw, (e, x) => finish(e ? raw : x));
        else finish(raw);
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('封面请求超时')));
    req.end();
  });
}

/** 与前端 is_cdnimg 一致：这些路径下的图被加密 */
function isCdnImg(url) {
  if (typeof url !== 'string' || !url) return false;
  return ['/xiao/', '/upload/upload/', '/upload_01/', '/uploads/', '/upload-images/'].some((seg) => url.includes(seg))
    || /(?:^https?:\/\/)pic\.[^/]+\//i.test(url)
    || /\.bnc(?:\?|$)/i.test(url);
}
/** 探测图片真实类型 */
function sniffImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}
/** AES-CBC 解密密文，已是明文则原样返回 */
function decryptCoverBytes(raw) {
  const plain = sniffImageType(raw);
  if (plain) return { mime: plain, body: raw };
  for (const mode of ['aes-128-cbc', 'aes-128-ecb']) {
    try {
      const decipher = mode === 'aes-128-cbc'
        ? crypto.createDecipheriv(mode, COVER_AES_KEY, COVER_AES_IV)
        : crypto.createDecipheriv(mode, Buffer.from(process.env.MRDS_ECB_KEY || '525202f9149e061d'), null);
      const out = Buffer.concat([decipher.update(raw), decipher.final()]);
      const mime = sniffImageType(out);
      if (mime) return { mime, body: out };
    } catch (_) {}
  }
  return null;
}
const coverCache = new Map();
const coverFailAt = new Map(); // 失败只负缓存 120s，避免一次性超时永久不显示
/** 单张封面：加密图 -> 解密 -> data URI；失败回退原 URL */
async function resolveCover(url) {
  if (!url || COVER_DISABLE) return url || '';
  if (coverCache.has(url)) return coverCache.get(url);
  const fAt = coverFailAt.get(url);
  if (fAt && Date.now() - fAt < 120000) return url;
  coverFailAt.delete(url);
  // 普通图片或 data URI 无需解密
  if (url.startsWith('data:') || !isCdnImg(url)) {
    coverFailAt.set(url, Date.now());
    return url;
  }
  try {
    const res = await fetchBinary(url);
    if (res.statusCode !== 200 || !res.body || !res.body.length) {
      coverFailAt.set(url, Date.now());
      return url;
    }
    const decoded = decryptCoverBytes(res.body);
    if (!decoded) {
      coverFailAt.set(url, Date.now());
      return url;
    }
    const dataUri = `data:${decoded.mime};base64,${decoded.body.toString('base64')}`;
    coverCache.set(url, dataUri);
    return dataUri;
  } catch (e) {
    logI(`[cover] 解密失败 ${String(url).slice(0, 80)}: ${e.message}`);
    coverFailAt.set(url, Date.now());
    return url;
  }
}
/** 限并发批量解析封面，失败不阻塞主链路 */
async function resolveCovers(list) {
  if (COVER_DISABLE || !Array.isArray(list) || !list.length) return list;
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

/* ---------------- 工具 ---------------- */
function cleanText(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
function fixUrl(u, host) {
  let s = String(u || '').trim()
    .replace(/&amp;/gi, '&').replace(/&#38;/g, '&');
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (s.startsWith('/') && host) return host + s;
  return s;
}
/** 还原 DPlayer data-config 里的 \/ 和 \u002f */
function decodeConfigUrl(u) {
  return String(u || '')
    .replace(/\\\//g, '/')
    .replace(/\\u002f/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/&amp;/gi, '&');
}

/* ---------------- 分类 ---------------- */
const CLASSES = [
  { type_id: '', type_name: '首页推荐' },
  { type_id: 'category/mrds', type_name: '每日大赛' },
  { type_id: 'category/rstt', type_name: '热搜吃瓜' },
  { type_id: 'category/ztds', type_name: '主题大赛' },
  { type_id: 'category/hjds', type_name: '混剪PMV' },
  { type_id: 'category/dypd', type_name: '影视国漫' },
  { type_id: 'category/omjp', type_name: '欧美精品' },
  { type_id: 'archives.html', type_name: '往期内容' },
];

/* ---------------- 列表解析 ---------------- */
function parseList(html, host) {
  const s = String(html || '');
  const list = [];
  const seen = new Set();
  // 卡片：article 里 meta[itemprop="url mainEntityOfPage"] 或 a[href=/archives/{id}/]
  const artRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let m;
  while ((m = artRe.exec(s)) !== null) {
    // 卡片里的 <script>loadBannerDirect(...)</script> 会污染后续正则，
    // 但封面又藏在它里面 —— 先单独抽出封面，再把 script 整段剥掉再解析字段。
    const rawBlock = m[0];
    let cover = '';
    const bm0 = rawBlock.match(/<meta[^>]*itemprop=["']image["'][^>]*content=["']([^"']+)["']/i)
      || rawBlock.match(/z-bg-loader-url=["']([^"']+)["']/i)
      || rawBlock.match(/loadBannerDirect\(\s*['"]([^'"]+)['"]/i)
      || rawBlock.match(/<img[^>]*src="(https?:\/\/[^"]*\.(?:jpe?g|png|webp|gif)[^"]*)"/i)
      || rawBlock.match(/<img[^>]*data-src="([^"]+)"/i);
    if (bm0) cover = fixUrl(bm0[1], host);

    const block = rawBlock
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<div[^>]*class="[^"]*display-none[^"]*"[\s\S]*?<\/div>\s*<\/div>/gi, ' ');
    const idM = block.match(/content="\/?archives\/(\d+)\/?"/i)
      || block.match(/href="\/?archives\/(\d+)\/?"/i);
    if (!idM) continue;
    const id = idM[1];
    if (seen.has(id)) continue;
    // 标题：去掉 <div class="wrap">热搜 HOT</div> 这类角标
    let title = '';
    const tm = block.match(/<h2[^>]*class="[^"]*post-card-title[^"]*"[^>]*>([\s\S]*?)<\/h2>/i);
    if (tm) title = cleanText(tm[1].replace(/<div[^>]*class="[^"]*wrap[^"]*"[\s\S]*?<\/div>/gi, ''));
    if (!title) {
      const tm2 = block.match(/<a[^>]*href="\/?archives\/\d+\/?"[^>]*title="([^"]*)"/i);
      if (tm2) title = cleanText(tm2[1]);
    }
    if (!title) continue;
    const pic = cover;
    // 作者 / 时间 / 分类：只从 post-card-info 里取，避免命中 head 区的 meta
    let author = '';
    let date = '';
    let cat = '';
    const infoM = block.match(/<div[^>]*class="[^"]*post-card-info[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    if (infoM) {
      const spans = infoM[1].match(/<span[^>]*>([\s\S]*?)<\/span>/gi) || [];
      if (spans[0]) author = cleanText(spans[0]).replace(/[•·\s]+$/, '');
      if (spans[1]) date = cleanText(spans[1]).replace(/[•·\s]+$/, '');
      if (spans.length >= 3) cat = cleanText(spans[spans.length - 1]);
    }
    // 热搜标记
    let hot = '';
    const hm = block.match(/class="[^"]*wraps[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    if (hm) hot = cleanText(hm[1]);

    seen.add(id);
    list.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic,
      vod_remarks: [hot, cat].filter(Boolean).join(' · '),
      vod_actor: author,
      vod_content: [date, cat].filter(Boolean).join(' · '),
      vod_tag: 'video',
      vod_url: `${host}/archives/${id}/`,
    });
  }
  return list;
}

/** 归档页（/archives.html）无封面，走纯文本兜底 */
function parseArchiveList(html, host) {
  const s = String(html || '');
  const list = [];
  const seen = new Set();
  const re = /<div class="brick">\s*<a href="\/?archives\/(\d+)\/?"[^>]*>\s*<span class="time">([^<]*)<\/span>\s*([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    const id = m[1];
    if (seen.has(id)) continue;
    seen.add(id);
    list.push({
      vod_id: id,
      vod_name: cleanText(m[3]),
      vod_pic: '',
      vod_remarks: cleanText(m[2]),
      vod_tag: 'video',
      vod_url: `${host}/archives/${id}/`,
    });
  }
  return list;
}

function parsePageCount(html) {
  const s = String(html || '');
  let max = 1;
  const re = /\/page\/(\d+)\//g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > max && n < 100000) max = n;
  }
  return max;
}

/* ---------------- 详情 ---------------- */
async function fetchDetail(id) {
  const cacheKey = `mrds:detail:${id}`;
  try {
    const cached = await OmniBox.getCache(cacheKey);
    if (cached) {
      const obj = typeof cached === 'string' ? JSON.parse(cached) : cached;
      if (obj && obj.vod_id) return obj;
    }
  } catch (_) {}

  const host = HOSTS[PREFERRED] || PRIMARY;
  const { body } = await fetchHtml(`/archives/${id}/`);
  if (!body) return null;

  // 标题
  const h1 = body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  let title = cleanText(h1 ? h1[1] : '');
  title = title.replace(/\s*[-–|]\s*每日大赛\s*$/i, '').trim();

  // 封面：itemprop="image"（og:image 是站点 social.jpg，不能用）
  let pic = '';
  const im = body.match(/itemprop="image"[^>]*content="([^"]+)"/i)
    || body.match(/<meta[^>]*itemprop="image"[^>]*content="([^"]+)"/i);
  if (im) pic = fixUrl(im[1], host);

  // 简介
  let content = '';
  const desc = body.match(/<meta[^>]*name="description"[^>]*content="([^"]+)"/i);
  if (desc) content = cleanText(desc[1]);

  // 视频：div.dplayer[data-config] 里的 video.url
  const media = [];
  const dpRe = /<div[^>]*class="[^"]*dplayer[^"]*"[^>]*data-config='([^']+)'/gi;
  let dm;
  while ((dm = dpRe.exec(body)) !== null) {
    try {
      const cfg = JSON.parse(decodeConfigUrl(dm[1]));
      const v = cfg && cfg.video && cfg.video.url;
      if (v) {
        const u = decodeConfigUrl(v);
        if (!media.some((x) => x.url === u)) media.push({ url: u, type: cfg.video.type || 'hls' });
      }
      const h265 = cfg && cfg.video_h265;
      if (Array.isArray(h265)) {
        for (const h of h265) {
          const u = decodeConfigUrl(h.url || h);
          if (u && !media.some((x) => x.url === u)) media.push({ url: u, type: 'h265' });
        }
      }
    } catch (_) {}
  }
  // 兜底：全页找 m3u8（含转义）
  if (!media.length) {
    const m8 = body.match(/https?:\\?\/\\?\/[^"'<>\s]+\.m3u8[^"'<>\s]*/gi);
    if (m8) {
      for (const u of m8.slice(0, 4)) {
        const real = decodeConfigUrl(u);
        if (!media.some((x) => x.url === real)) media.push({ url: real, type: 'hls' });
      }
    }
  }

  // 关键词
  const tags = [];
  const kw = body.match(/关键词：([^<]+)/i);
  if (kw) {
    (kw[1].match(/#([^\s#]+)/g) || []).forEach((t) => {
      const v = t.replace(/^#/, '');
      if (v && !tags.includes(v)) tags.push(v);
    });
  }

  const episodes = media.map((x, i) => ({
    name: media.length > 1 ? `线路${i + 1}${x.type === 'h265' ? ' (H265)' : ''}` : '正片',
    playId: x.url,
  }));

  const vod = {
    vod_id: id,
    vod_name: title || `每日大赛 ${id}`,
    vod_pic: pic,
    vod_content: [content, tags.length ? `标签：${tags.join('、')}` : ''].filter(Boolean).join('\n'),
    vod_remarks: episodes.length ? `${episodes.length} 条线路` : '',
    vod_play_sources: episodes.length ? [{ name: '每日大赛', episodes }] : [],
    _id: id,
    _host: host,
  };
  if (episodes.length) {
    vod.vod_play_from = '每日大赛';
    vod.vod_play_url = episodes.map((e) => `${e.name}$${e.playId}`).join('#');
  }
  try { await OmniBox.setCache(cacheKey, vod, 1800); } catch (_) {}
  return vod;
}

/* ---------------- 播放 ---------------- */
async function play(params, context) {
  const rawId = String((params && (params.playId || params.id || params.url)) || '').trim();
  logI(`play playId=${rawId.slice(0, 110)} from=${(context && context.from) || 'web'}`);
  if (!rawId) return { parse: 0, jx: 0, url: '', urls: [] };

  const host = HOSTS[PREFERRED] || PRIMARY;
  let url = decodeConfigUrl(rawId);
  url = fixUrl(url, host);

  const header = {}; // 实测 m3u8/分片/AES key 均 ACAO:* 无防盗链，空 header 避免宿主 proxy-play 开销

  if (/\.(m3u8|mp4)(\?|#|$)/i.test(url)) {
    return { parse: 0, jx: 0, flag: '每日大赛', url, urls: [{ name: '正片', url }], header };
  }
  // 数字 id → 现场解析详情拿第一路
  if (/^\d+$/.test(url)) {
    try {
      const v = await fetchDetail(url);
      const first = v && v.vod_play_sources[0] && v.vod_play_sources[0].episodes[0];
      if (first) return {
        parse: 0, jx: 0, flag: '每日大赛',
        url: first.playId,
        urls: [{ name: '正片', url: first.playId }],
        header,
      };
    } catch (_) {}
  }
  return { parse: 1, jx: 0, flag: '每日大赛', url, urls: [{ name: '正片', url }], header };
}

/* ---------------- 五个方法 ---------------- */
async function home(params, context) {
  logI(`home from=${(context && context.from) || 'web'}`);
  const cls = CLASSES.map((c) => ({ type_id: c.type_id, type_name: c.type_name }));
  let list = [];
  try {
    const { body, host } = await fetchHtml('/');
    list = parseList(body, host);
    list = await resolveCovers(list);
    logI(`home 返回 ${list.length} 条，封面解密 ${list.filter((v) => /^data:image/.test(v.vod_pic || '')).length} 张`);
  } catch (e) {
    logE(`home 异常: ${e.message}`);
  }
  return { class: cls, filters: {}, list, parse: 0, jx: 0 };
}

async function category(params, context) {
  const typeId = String((params && (params.categoryId || params.type_id || params.tid)) || '').trim();
  const page = Math.max(1, Number((params && params.page) || 1));
  logI(`category type=${typeId || '(首页)'} page=${page}`);
  let list = [];
  let pagecount = 1;
  try {
    let path;
    if (!typeId) path = page > 1 ? `/page/${page}/` : '/';
    else if (typeId === 'archives.html') path = page > 1 ? `/archives/page/${page}/` : '/archives.html';
    else {
      const slug = typeId.replace(/^\/+|\/+$/g, '');
      path = page > 1 ? `/${slug}/page/${page}/` : `/${slug}/`;
    }
    const { body, host } = await fetchHtml(path);
    list = parseList(body, host);
    if (!list.length && /archives\.html|brick/.test(path)) list = parseArchiveList(body, host);
    list = await resolveCovers(list);
    pagecount = parsePageCount(body);
    logI(`category 返回 ${list.length} 条，共 ${pagecount} 页`);
  } catch (e) {
    logE(`category 异常: ${e.message}`);
  }
  return { page, pagecount, total: pagecount * list.length, limit: list.length, list };
}

async function detail(params, context) {
  const idRaw = String((params && (params.id || params.vod_id || params.videoId)) || '').trim();
  logI(`detail id=${idRaw}`);
  if (!idRaw) return { list: [] };
  let id = idRaw;
  const um = idRaw.match(/\/archives\/(\d+)/i);
  if (um) id = um[1];
  if (!/^\d+$/.test(id)) return { list: [] };
  try {
    const v = await fetchDetail(id);
    if (!v) return { list: [] };
    await resolveCovers([v]);
    logI(`detail 成功: ${v.vod_name.slice(0, 40)}，${(v.vod_play_sources[0] && v.vod_play_sources[0].episodes.length) || 0} 条线路`);
    return { list: [v] };
  } catch (e) {
    logE(`detail 异常: ${e.message}`);
    return { list: [] };
  }
}

async function search(params, context) {
  const wd = String((params && (params.wd || params.keyword || params.k)) || '').trim();
  const page = Math.max(1, Number((params && params.page) || 1));
  logI(`search wd=${wd} page=${page}`);
  if (!wd) return { page, pagecount: 1, total: 0, limit: 0, list: [] };
  let list = [];
  try {
    // 搜索路由 /search/{关键词}/；?s= 会 302，不能用
    const path = page > 1
      ? `/search/${encodeURIComponent(wd)}/page/${page}/`
      : `/search/${encodeURIComponent(wd)}/`;
    const { body, host } = await fetchHtml(path);
    list = parseList(body, host);
    list = await resolveCovers(list);
    logI(`search 返回 ${list.length} 条`);
  } catch (e) {
    logE(`search 异常: ${e.message}`);
  }
  return { page, pagecount: list.length >= 10 ? page + 1 : page, total: list.length, limit: list.length, list };
}

const exported = { home, category, detail, search, play };
module.exports = exported;
runner.run(exported);
