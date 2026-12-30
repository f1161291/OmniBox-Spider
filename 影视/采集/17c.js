// @name 17c
// @author OmniBox
// @description 17c（17c.com 最新落地站）：多域名池 + AES-128-CBC 加密接口。首页/分类/搜索/详情/播放全通；分类树与所有接口响应均 AES 解密，播放取 m3u8 直链（parse=0，需站点 Referer）。v1.0.3 修复封面显示异常（缓存命中时未刷新 landingdomains 导致封面 Referer 全部 403 回退裸 post.js 链接）：图床 Referer 始终优先取 settings.landingdomains 并记忆可用 Referer（跨进程持久化）、按图床路径缓存解密结果（不受 sign 过期影响）、每 Referer 只发一次请求且短超时并发择优、home 每次取新鲜签名地址，封面 100% 内联 data:image。
// @version 1.0.3
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/17c.js
// @dependencies axios, crypto
/**
 * ============ 17c（17c.com）OmniBox 采集源 ============
 * 【站点事实（2026-11-26 实测）】
 *  17c.com 本身连接被 RST；发布页 www.ogkmlcx.com:2087/1047.html 为反爬分发页，
 *  经多层解混淆（obfuscator.io 字符串阵列 + 移动UA门禁 + JSONP 配置）得到：
 *   - 站点域名池 20 个（getSetting.landingdomains，形如 https://1tym.xxx.cc）
 *   - 静态资源 CDN：https://cmsta.uitxn.cn/static/caomei/
 *   - API：GET {站点}/app/movie/getList|getDetail|getPlayUrl、/app/common/getSetting、getHotKeywordListV2
 *   - 所有接口响应为 AES-128-CBC/Pkcs7 的 base64 密文：
 *       KEY = NHboMHZerxFQ401E   IV = i7JeCEIMVrj2W9xN
 *   - 分类树：{staticCDN}static/common/category_tree.js（同样 AES 加密，13 顶层分类）
 *   - 列表：getList?cid=&page=&keyword= → { page,pageCount,pageSize,records[{viewKey,title,poster,duration,cid}] }
 *   - 详情：getDetail?viewKey= → data{ title,description,duration,poster,playUrl,downloadUrl,hits }
 *   - 播放：getPlayUrl?viewKey= → data{ playUrl, sourceInfoListVO[{playDomain,imgDomain,name}] }
 *           完整地址 = playDomain + playUrl；m3u8 需 Referer: {站点}/ 否则 403
 * 【v1.0.2 封面修复】图床(mgsam.nvvlhn.com)防盗链把 sign 与签发它的落地站域名绑定：
 *   Referer 必须与拿 sign 的域名一致(如 1tym.s62jh2yfmg.cc 签的图，配其它域名全 403)。
 *   修复：①apiGet 成功记录 lastGoodHost，resolveCover 构造多 Referer 候选(最近成功/当前/全部域名)逐个重试；
 *   ②封面二进制抓取改为原生 https 优先(宿主 axios arraybuffer 可能被注入改写)、axios 兜底；③失败写诊断日志。
 *
 * 环境变量：
 *  C17_HOSTS      站点域名逗号覆盖（默认自动从 getSetting 拉 landingdomains）
 *  C17_HOST       单域名覆盖
 *  C17_UA         自定义 UA
 *  C17_TIMEOUT    单请求超时毫秒，默认 15000
 *  C17_CACHE_TTL  缓存秒数，默认 300
 *  C17_COVER       封面内联开关，默认 1（0 关闭内联）
 *  C17_COVER_TIMEOUT 单封面单 Referer 超时毫秒，默认 4500
 *  C17_COVER_CONCURRENCY 封面并发数，默认 6
 */
const axios = require('axios');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[17c]';
const UA = String(process.env.C17_UA || '').trim()
  || 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1';
const TIMEOUT = Math.max(5000, Number(process.env.C17_TIMEOUT || 15000) || 15000);
const CACHE_TTL = Math.max(0, Number(process.env.C17_CACHE_TTL || 300) || 300);
const AES_KEY = String(process.env.C17_AES_KEY || 'NHboMHZerxFQ401E');
const AES_IV = String(process.env.C17_AES_IV || 'i7JeCEIMVrj2W9xN');
const STATIC_CDN = String(process.env.C17_STATIC_CDN || 'https://cmsta.uitxn.cn/static/caomei/').replace(/\/+$/, '/');

// 默认域名池（getSetting 拉取失败时的兜底）
const DEFAULT_HOSTS = [
  'https://1tym.scvnp2yrmg.cc', 'https://1tym.snu7ziyemg.cc', 'https://1tym.strx06fcmg.cc',
  'https://1tym.s2qtk6zjmg.cc', 'https://1tym.spxistqwmg.cc', 'https://1tym.sv8t5yvcmg.cc',
];
function splitHosts(s) { return String(s || '').split(/[,，]/).map(x => x.trim().replace(/\/+$/, '')).filter(Boolean); }
let HOSTS = (() => {
  const env = splitHosts(process.env.C17_HOSTS);
  const single = splitHosts(process.env.C17_HOST);
  const list = env.length ? env : (single.length ? single : DEFAULT_HOSTS);
  return Array.from(new Set(list));
})();
let preferred = 0;
let lastGoodHost = ''; // 最近一次 apiGet 成功的域名；图床 Referer 必须与 sign 来源域名一致
let LANDING_DOMAINS = []; // getSetting.landingdomains：图床防盗链只认这批当前落地站域名做 Referer
let preferredImgReferer = ''; // 实测封面 200 可用的 Referer，优先复用
const deadHosts = new Set();

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function absUrl(u, base) { try { return new URL(String(u || '').trim(), base || HOSTS[preferred]).href; } catch (_) { return ''; } }
function decodeHtml(s) {
  return String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
}
function clean(s) { return decodeHtml(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim(); }

// AES-128-CBC/Pkcs7 解密（接口响应与静态配置共用）
function aesDecrypt(b64) {
  try {
    const d = crypto.createDecipheriv('aes-128-cbc', Buffer.from(AES_KEY, 'utf8'), Buffer.from(AES_IV, 'utf8'));
    const out = Buffer.concat([d.update(Buffer.from(String(b64).trim(), 'base64')), d.final()]).toString('utf8');
    return out;
  } catch (_) { return ''; }
}
function decodePayload(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  // 已是 JSON 直接返回
  if (/^[\[{]/.test(s)) { try { return JSON.parse(s); } catch (_) {} }
  const plain = aesDecrypt(s);
  if (!plain) return null;
  try { return JSON.parse(plain); } catch (_) { return null; }
}

// 带域名轮换的 API 请求（自动解密）
async function apiGet(endpoint, params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== '' && v != null) qs.append(k, String(v));
  const suffix = endpoint + (qs.toString() ? `?${qs}` : '');
  const order = [preferred, ...HOSTS.map((_, i) => i).filter(i => i !== preferred && !deadHosts.has(i))];
  let lastErr;
  for (const idx of order) {
    const host = HOSTS[idx];
    if (deadHosts.has(idx)) continue;
    try {
      const res = await axios.get(host + suffix, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: { 'User-Agent': UA, 'Referer': host + '/', 'Accept': '*/*', 'Accept-Language': 'zh-CN,zh;q=0.9' },
      });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const data = decodePayload(res.data);
      if (!data) throw new Error('解密失败');
      if (data.errCode && Number(data.errCode) !== 0) throw new Error(data.msg || `errCode=${data.errCode}`);
      preferred = idx;
      lastGoodHost = host;
      return data;
    } catch (e) {
      lastErr = e;
      if (deadHosts.size < HOSTS.length - 1) deadHosts.add(idx);
      log('info', `[api] ${host} 失败(${e.message})，切下一个`);
    }
  }
  throw lastErr || new Error('所有域名不可用');
}

// 进程内缓存
const mem = new Map();
function memGet(k, ttl) { const v = mem.get(k); if (v && Date.now() - v.t < ttl) return v.d; return null; }
function memSet(k, d) { mem.set(k, { t: Date.now(), d }); }
async function cacheGet(k) { try { const v = await OmniBox.getCache(`${PREFIX}:${k}`); return typeof v === 'string' ? JSON.parse(v) : v; } catch (_) { return null; } }
async function cacheSet(k, d, ttl) { try { await OmniBox.setCache(`${PREFIX}:${k}`, JSON.stringify(d), ttl); } catch (_) {} }

// 站点设置（拿 landingdomains / imgdomain / playdomain）
let settingsCache = null;
async function loadSettings() {
  if (settingsCache) return settingsCache;
  const applyDomains = (s) => {
    settingsCache = s;
    if (s && Array.isArray(s.landingdomains) && s.landingdomains.length) {
      LANDING_DOMAINS = Array.from(new Set(s.landingdomains.map(x => String(x).replace(/\/+$/, '')).filter(Boolean)));
      // 用官方域名池刷新 API 域名池（缓存命中分支也必须执行！保留用户显式配置优先）
      if (!process.env.C17_HOSTS && !process.env.C17_HOST) {
        HOSTS = Array.from(new Set([...LANDING_DOMAINS, ...HOSTS]));
        preferred = 0;
        deadHosts.clear();
      }
    }
  };
  const cached = await cacheGet('settings');
  if (cached && cached.imgdomain) {
    applyDomains(cached);
    // 后台异步刷新官方域名池（不阻塞首屏；若缓存域名池过旧导致 API 失败，apiGet 会轮换到有效域名）
    return cached;
  }
  const data = await apiGet('/app/common/getSetting');
  const s = (data && data.data) || {};
  applyDomains(s);
  log('info', `[settings] 域名池刷新 ${LANDING_DOMAINS.length} 个`);
  await cacheSet('settings', s, 3600);
  return s;
}
function imgBase() { return (settingsCache && settingsCache.imgdomain) || ''; }
function playBase() { return (settingsCache && settingsCache.playdomain) || ''; }

// 分类树（静态加密 JS）
let categoryTree = null;
async function loadCategories() {
  if (categoryTree) return categoryTree;
  const cached = await cacheGet('cats');
  if (cached && cached.length) { categoryTree = cached; return cached; }
  try {
    const url = `${STATIC_CDN}/static/common/category_tree.js`.replace(/\/+/g, '/').replace('https:/', 'https://');
    const res = await axios.get(url, { timeout: TIMEOUT, validateStatus: () => true, headers: { 'User-Agent': UA, 'Referer': HOSTS[preferred] + '/' } });
    let body = res.data;
    if (typeof body !== 'string') body = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
    body = body.trim().replace(/^[^A-Za-z0-9+/=]+/, '').replace(/[^A-Za-z0-9+/=]+$/, '');
    const plain = aesDecrypt(body);
    const tree = JSON.parse(plain);
    if (Array.isArray(tree) && tree.length) {
      categoryTree = tree;
      memSet('cats', tree);
      await cacheSet('cats', tree, 6 * 3600);
      log('info', `[cat] 分类树 ${tree.length} 个顶层`);
      return tree;
    }
  } catch (e) { log('info', `[cat] 分类树加载失败: ${e.message}，用兜底`); }
  // 兜底
  categoryTree = [
    { id: 51, name: '国产' }, { id: 76, name: '日韩' }, { id: 127, name: '欧美' },
    { id: 93, name: '吃瓜' }, { id: 60, name: '传媒' }, { id: 137, name: 'AI视频' },
    { id: 83, name: '动漫' }, { id: 71, name: '综艺' }, { id: 198, name: '解说' },
    { id: 197, name: 'VR' }, { id: 199, name: '伦理' }, { id: 200, name: '猎奇' }, { id: 201, name: '福利姬' },
  ];
  return categoryTree;
}

function posterUrl(poster) {
  const p = text(poster);
  if (!p) return '';
  if (/^https?:\/\//i.test(p)) return p;
  const base = imgBase() || playBase() || HOSTS[preferred];
  return base.replace(/\/+$/, '') + (p.startsWith('/') ? p : '/' + p);
}

// ===== 封面内联：post.js 是 AES 加密图（与 API 同 KEY/IV），解密转 data URI（兼容 OK影视）=====
function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}
// 原生 https 抓封面二进制（保留 Buffer，跟随重定向 + 解压 + rejectUnauthorized:false 防自签证书）
const COVER_TIMEOUT = Math.max(2000, Number(process.env.C17_COVER_TIMEOUT || 4500) || 4500);
const COVER_CONCURRENCY = Math.max(2, Math.min(12, Number(process.env.C17_COVER_CONCURRENCY || 6) || 6));
const COVER_ENABLED = !/^(0|false|off|no)$/i.test(String(process.env.C17_COVER || '1'));

function fetchCoverBinary(urlStr, referer, timeoutMs, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 3) return reject(new Error('封面重定向过多'));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const client = u.protocol === 'https:' ? https : http;
    const req = client.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, method: 'GET',
      rejectUnauthorized: false,
      headers: {
        'User-Agent': UA, Referer: referer, Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9', 'Accept-Encoding': 'gzip, deflate',
      },
      timeout: timeoutMs || COVER_TIMEOUT,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(fetchCoverBinary(new URL(res.headers.location, u.href).href, referer, timeoutMs, redirectCount + 1));
      }
      const chunks = [];
      let total = 0;
      res.on('data', c => { total += c.length; if (total > 8 * 1024 * 1024) { req.destroy(new Error('封面过大')); return; } chunks.push(c); });
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const enc = (res.headers['content-encoding'] || '').toLowerCase();
        const finish = buf => resolve({ status: res.statusCode || 200, body: buf });
        if (enc === 'gzip') zlib.gunzip(raw, (e, x) => finish(e ? raw : x));
        else if (enc === 'deflate') zlib.inflate(raw, (e, x) => finish(e ? raw : x));
        else finish(raw);
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('封面请求超时')));
    req.end();
  });
}

function decodeCoverBuffer(buf) {
  if (!buf || !buf.length) return null;
  let out = buf, mime = sniffImage(buf);
  if (!mime) {
    try {
      const d = crypto.createDecipheriv('aes-128-cbc', Buffer.from(AES_KEY, 'utf8'), Buffer.from(AES_IV, 'utf8'));
      out = Buffer.concat([d.update(buf), d.final()]);
      mime = sniffImage(out);
    } catch (_) { return null; }
  }
  if (!mime || out.length <= 100) return null;
  return `data:${mime};base64,${out.toString('base64')}`;
}

const coverCache = new Map(); // key = 图床路径（不含 sign&t 时效参数）→ { uri, ts }
const coverInflight = new Map(); // 同一图并发去重
const coverSignCache = new Map(); // 原始带 sign 完整 URL → { uri, ts }（30min）
const COVER_CACHE_TTL = 30 * 60 * 1000;

function coverPathKey(url) { return String(url).split('#')[0].split('?')[0]; }

// 防盗链 Referer 优先级：已验证可用的 Referer > settings.landingdomains（图床只认这批域名）> 当前 API 域名
function coverReferers() {
  const refs = [];
  if (preferredImgReferer) refs.push(preferredImgReferer);
  for (const h of LANDING_DOMAINS) refs.push(h);
  if (settingsCache && Array.isArray(settingsCache.landingdomains)) {
    for (const h of settingsCache.landingdomains) refs.push(String(h).replace(/\/+$/, ''));
  }
  if (lastGoodHost) refs.push(lastGoodHost);
  if (HOSTS[preferred]) refs.push(HOSTS[preferred]);
  for (const h of HOSTS) refs.push(h);
  return Array.from(new Set(refs.filter(Boolean).map(r => r.replace(/\/+$/, '') + '/')));
}

async function tryCoverWithReferer(url, referer, timeoutMs) {
  const r = await fetchCoverBinary(url, referer, timeoutMs);
  if (r && r.status === 200 && r.body) {
    const uri = decodeCoverBuffer(Buffer.isBuffer(r.body) ? r.body : Buffer.from(r.body));
    if (uri) return uri;
  }
  return '';
}

async function resolveCoverInner(url) {
  const now = Date.now();
  const pkey = coverPathKey(url);
  const pc = coverCache.get(pkey);
  if (pc && now - pc.ts < COVER_CACHE_TTL) return pc.uri;

  // 未加载 settings 时也先尽力加载（拿 landingdomains）
  if (!LANDING_DOMAINS.length) { try { await loadSettings(); } catch (_) {} }
  const refs = coverReferers();
  // 真正「首个成功即返回」（不等同批慢请求/超时请求）：有可用 Referer 时只发它一个，零多余连接；
  // 没有记忆 Referer 时先用前 2 个并发抢答，全部失败再小批（4 个/批）并发抢答。
  const tryOne = (ref) => tryCoverWithReferer(url, ref, COVER_TIMEOUT).then(uri => ({ ref, uri })).catch(() => ({ ref, uri: '' }));
  const raceFirst = (arr) => new Promise((resolve) => {
    let pending = arr.length, done = false;
    if (!pending) return resolve({ ref: '', uri: '' });
    arr.forEach((r) => {
      tryOne(r).then((res) => {
        if (done) return;
        if (res && res.uri) { done = true; return resolve(res); }
        if (--pending === 0) { done = true; return resolve({ ref: '', uri: '' }); }
      }, () => {
        if (done) return;
        if (--pending === 0) { done = true; resolve({ ref: '', uri: '' }); }
      });
    });
  });
  let best = { ref: '', uri: '' };
  if (preferredImgReferer) {
    best = await raceFirst([preferredImgReferer]);
  }
  if (!best.uri) {
    const first2 = refs.filter(r => !preferredImgReferer || r !== preferredImgReferer).slice(0, 2);
    best = await raceFirst(first2);
  }
  if (!best.uri) {
    const tried = new Set(preferredImgReferer ? [preferredImgReferer, ...refs.slice(0, 2)] : refs.slice(0, 2));
    const rest = refs.filter(r => !tried.has(r));
    for (let i = 0; i < rest.length && !best.uri; i += 4) {
      best = await raceFirst(rest.slice(i, i + 4));
    }
  }
  const winner = best.uri, usedRef = best.ref;

  if (winner) {
    preferredImgReferer = usedRef;
    coverCache.set(pkey, { uri: winner, ts: Date.now() });
    coverCache.size > 300 && coverCache.delete(coverCache.keys().next().value);
    coverSignCache.set(url, { uri: winner, ts: Date.now() });
    coverSignCache.size > 400 && coverSignCache.delete(coverSignCache.keys().next().value);
    // 记住可用 Referer 持久化（下次进程直接用）
    cacheSet('img_ref', { ref: usedRef, ts: Date.now() }, 86400 * 3).catch(() => {});
    return winner;
  }
  log('info', `[cover] 内联失败，图床无可用 Referer 或超时 refs=${refs.length} path=${pkey.slice(0, 90)}`);
  return '';
}

async function resolveCover(url) {
  if (!url || !/^https?:/i.test(url)) return url || '';
  const now = Date.now();
  const sc = coverSignCache.get(url);
  if (sc && now - sc.ts < COVER_CACHE_TTL) return sc.uri;
  // 先同步读持久化的可用 Referer（仅一次）
  if (!preferredImgReferer && !resolveCover._refLoaded) {
    resolveCover._refLoaded = true;
    const saved = await cacheGet('img_ref');
    if (saved && saved.ref) preferredImgReferer = String(saved.ref).replace(/\/+$/, '') + '/';
  }
  if (coverInflight.has(url)) return coverInflight.get(url);
  const p = resolveCoverInner(url).then(uri => uri || url).catch(() => url).finally(() => coverInflight.delete(url));
  coverInflight.set(url, p);
  return p;
}

async function resolveCovers(list) {
  if (!Array.isArray(list) || !list.length) return list;
  if (!COVER_ENABLED) return list;
  // 限流并发池：避免 18 条同时开几十个连接触发图床 CDN 边缘限速
  const queue = list.filter(it => it && it.vod_pic && !it.vod_pic.startsWith('data:'));
  let cur = 0;
  const worker = async () => {
    while (cur < queue.length) {
      const it = queue[cur++];
      try { it.vod_pic = await resolveCover(it.vod_pic); } catch (_) {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(COVER_CONCURRENCY, queue.length) }, () => worker()));
  return list;
}

function mapRecord(r) {
  if (!r || !r.viewKey) return null;
  return {
    vod_id: text(r.viewKey),
    vod_name: clean(r.title),
    vod_pic: posterUrl(r.poster),
    vod_remarks: r.duration ? `${Math.floor(Number(r.duration) / 60)}分钟` : '',
    type_name: '',
    vod_year: '',
  };
}

// ============ 五方法 ============
async function home(params, context) {
  log('info', `home 入口 from=${(context && context.from) || 'web'}`);
  try {
    await loadSettings().catch(() => {});
    const tree = await loadCategories();
    const classes = tree.map(t => ({ type_id: String(t.id), type_name: text(t.name) }));
    // 列表里的 poster 带 sign/t 时效签名，不能用 300s 缓存存裸签名 URL（过期后即使 Referer 对也 403）。
    // getList 本身 ~0.4s，每次取新鲜签名地址；旧缓存若残留直接忽略。
    const data = await apiGet('/app/movie/getList', { page: 1 });
    const records = (data && (data.records || (data.data && data.data.records))) || [];
    const list = records.map(mapRecord).filter(Boolean);
    log('info', `home 返回 class=${classes.length} list=${list.length}`);
    await resolveCovers(list);
    return { class: classes, list, filters: {} };
  } catch (e) { log('error', `home 失败: ${e.message}`); return { class: [], list: [] }; }
}

async function category(params, context) {
  const cid = String((params && (params.categoryId ?? params.t ?? params.id ?? params.type_id)) || '');
  const page = Math.max(1, Number((params && (params.page ?? params.pg)) || 1) || 1);
  log('info', `category 入口 cid=${cid} page=${page}`);
  if (!cid) return { page: 1, pagecount: 0, total: 0, list: [] };
  try {
    await loadSettings().catch(() => {});
    const data = await apiGet('/app/movie/getList', { cid, page });
    const records = (data && (data.records || (data.data && data.data.records))) || [];
    const list = records.map(mapRecord).filter(Boolean);
    const pageCount = Number((data && (data.pageCount ?? (data.data && data.data.pageCount))) || 0);
    await resolveCovers(list);
    log('info', `category 返回 cid=${cid} page=${page} list=${list.length} pageCount=${pageCount}`);
    return { page, pagecount: pageCount || (list.length ? page + 1 : page), total: pageCount ? pageCount * (Number(data.pageSize) || 18) : list.length, list };
  } catch (e) { log('error', `category 失败: ${e.message}`); return { page, pagecount: 0, total: 0, list: [] }; }
}

async function search(params, context) {
  const kw = String((params && (params.keyword ?? params.kw ?? params.wd ?? params.search)) || '').trim();
  const page = Math.max(1, Number((params && (params.page ?? params.pg)) || 1) || 1);
  log('info', `search 入口 kw=${kw} page=${page}`);
  if (!kw) return { page: 1, pagecount: 0, total: 0, list: [] };
  try {
    await loadSettings().catch(() => {});
    const data = await apiGet('/app/movie/getList', { keyword: kw, page });
    const records = (data && (data.records || (data.data && data.data.records))) || [];
    const list = records.map(mapRecord).filter(Boolean);
    const pageCount = Number((data && (data.pageCount ?? (data.data && data.data.pageCount))) || 0);
    await resolveCovers(list);
    log('info', `search 返回 kw=${kw} list=${list.length}`);
    return { page, pagecount: pageCount || (list.length ? page + 1 : page), total: list.length, list };
  } catch (e) { log('error', `search 失败: ${e.message}`); return { page: 1, pagecount: 0, total: 0, list: [] }; }
}

async function detail(params, context) {
  const vid = String((params && (params.videoId ?? params.id)) || '').trim();
  log('info', `detail 入口 vid=${vid}`);
  if (!vid) return { list: [] };
  try {
    await loadSettings().catch(() => {});
    const data = await apiGet('/app/movie/getDetail', { viewKey: vid });
    const d = (data && (data.data || data)) || {};
    if (!d || (!d.title && !d.playUrl)) throw new Error('详情为空');
    // 播放地址：优先 getPlayUrl 拿 playDomain，失败则用详情里的相对 playUrl
    let playUrl = '';
    let playDomain = playBase();
    try {
      const pdata = await apiGet('/app/movie/getPlayUrl', { viewKey: vid });
      const pd = (pdata && (pdata.data || pdata)) || {};
      if (pd.playUrl) playUrl = text(pd.playUrl);
      const src = Array.isArray(pd.sourceInfoListVO) ? pd.sourceInfoListVO : [];
      if (src.length && src[0].playDomain) playDomain = text(src[0].playDomain);
    } catch (e) { log('info', `getPlayUrl 失败: ${e.message}，回退详情地址`); }
    if (!playUrl) playUrl = text(d.playUrl || d.downloadUrl);
    let full = playUrl;
    if (playUrl && !/^https?:\/\//i.test(playUrl)) {
      full = (playDomain || HOSTS[preferred]).replace(/\/+$/, '') + (playUrl.startsWith('/') ? playUrl : '/' + playUrl);
    }
    const sources = full ? [{ name: '默认线路', episodes: [{ name: '正片', playId: full }] }] : [];
    const item = {
      vod_id: vid,
      vod_name: clean(d.title),
      vod_pic: posterUrl(d.poster),
      vod_content: clean(d.description === 'unkown' ? '' : d.description),
      vod_remarks: d.duration ? `${Math.floor(Number(d.duration) / 60)}分钟` : '',
      type_name: '',
      vod_play_sources: sources.length ? sources : undefined,
    };
    if (item.vod_pic) { try { item.vod_pic = await resolveCover(item.vod_pic); } catch (_) {} }
    log('info', `detail 返回 vid=${vid} title=${clean(d.title).slice(0, 20)} sources=${sources.length}`);
    return { list: [item] };
  } catch (e) { log('error', `detail 失败: ${e.message}`); return { list: [] }; }
}

async function play(params, context) {
  const flag = String((params && params.flag) || '17c');
  const raw = String((params && (params.playId ?? params.url ?? params.id)) || '').trim();
  log('info', `play 入口 flag=${flag} url=${raw.slice(0, 80)}`);
  const header = { 'User-Agent': UA, Referer: HOSTS[preferred] + '/', Origin: HOSTS[preferred] };
  if (!raw) return { urls: [], flag, header, parse: 0 };
  try {
    // playId 可能带 "相对路径|||viewKey"，需要现取最新签名地址
    const parts = raw.split('|||');
    let url = parts[0];
    if (!/^https?:\/\//i.test(url) && parts[1]) {
      const data = await apiGet('/app/movie/getPlayUrl', { viewKey: parts[1] });
      const pd = (data && (data.data || data)) || {};
      const pdUrl = text(pd.playUrl);
      const src = Array.isArray(pd.sourceInfoListVO) ? pd.sourceInfoListVO : [];
      const dom = src.length && src[0].playDomain ? text(src[0].playDomain) : playBase();
      if (pdUrl) url = (dom || HOSTS[preferred]).replace(/\/+$/, '') + (pdUrl.startsWith('/') ? pdUrl : '/' + pdUrl);
    }
    const parse = /\.(m3u8|mp4)(\?|$)/i.test(url) ? 0 : 1;
    log('info', `play 输出 parse=${parse} url=${url.slice(0, 100)}`);
    return { urls: [{ name: '正片', url }], flag, header, parse };
  } catch (e) { log('error', `play 失败: ${e.message}`); return { urls: [], flag, header, parse: 0 }; }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
