/**
 * @name 爱豆 (aida5)
 * @version 1.6.9
 * @description 爱豆 (w18.aida5.buzz)：AES-CBC+md5 签名接口逆向；修复封面（vodPic 为整段字节反转的 JPEG，脚本内反转并转 data:image/jpeg）与播放（失效的 vodPlayServer 改回主站 /api/m3u8/ 真实 m3u8）；/awsapi 的 POST 走原生 node https；跟随重定向、自动解压 gzip/br、镜像容灾；修复分类/搜索返回 page、limit 为字符串导致宿主 Go 结构体解析失败（改为数值）；v1.6.6 修复视频加载不出来：站点按 UA 分流，移动 UA（Android/iOS）请求 /api/m3u8/ 与全站一律 404、curl/okhttp/Java 类 UA 被挂起（tarpit），宿主网页播放器带着浏览器自己的 UA 无法取到清单 → 脚本内起本地 m3u8 中转（服务端用桌面 UA 取清单回发，分片 URL 不做 UA 校验无需中转）；v1.6.7 按用户要求「没必要时不要走中转」：只在确实识别出移动/抓取类 UA 时才启用本地中转，UA 未知或桌面 UA 一律直链（不占端口）；v1.6.8 桌面直链仍加载不出来：站点清单 `#EXT-X-KEY` 是相对 URI（`URI="/api/m3u8/md5/xxx.php"`）且不带 `IV`（复核 71843/72099 均如此），部分宿主播放器不解析相对 KEY、不套用「无 IV 用媒体序号」默认规则 → 解密失败；play 直链前先取一次清单检查（相对 URI / 缺 IV 任一命中才起中转），中转把清单规范化为绝对 URI + 每段显式 `IV=0x<媒体序号>`，分片经中转流式转发（`Content-Type: video/mp2t`、透传 Range）；无命中时仍直链不占端口；v1.6.9 彻底修复「视频加载不出来」：根因①`play` 给直链/中转都带非空 header 导致宿主前端全部包进 /api/spider-source/proxy-play（30s 超时且 KEY/分片不带 UA 头）→ 改为恒返回 `header:{}` 让播放器直连；②上游对含 iPhone/Android/AppleCoreMedia 的 UA 连 AES KEY 也返回 404，而分片 CDN 全 UA 200 且 CORS * → 本地中转只中转 m3u8 清单和 KEY（/aidou/key 用桌面 UA 拉密钥+缓存），KEY URI 改写为与清单同源的 `/aidou/key?u=` 并补显式 IV，分片保留原始绝对地址直连；桌面/ExoPlayer/VLC/CFNetwork 等上游放行的 UA 直接返回上游 m3u8（无预取清单延迟、无需开端口）

 *
 * 【环境变量】
 *  SITE_API                 主站地址，默认 https://w18.aida5.buzz
 *  AIDOU_MIRRORS            备用镜像域名（逗号分隔），主站不可达时自动切换
 *  AIDOU_TIMEOUT            API 请求超时毫秒，默认 15000
 *  AIDOU_PLAY_HOST          播放域名覆盖，默认沿用 SITE_API（站点下发的 vodPlayServer 已失效）
 *  AIDOU_COVER_TIMEOUT      封面二进制抓取超时，默认 8000
 *  AIDOU_COVER_CONCURRENCY  封面并发数，默认 6
 *  AIDOU_COVER_DISABLE      设为 1 关闭封面反转（回退原始 URL，仅排障用）
 *  AIDOU_RELAY             本地中转开关：'' 自动（上游会 404 的 UA 如 iPhone/Android/AppleCoreMedia → 中转清单+KEY；桌面/ExoPlayer/VLC 等直链不占端口）、'0' 关闭（强制直链）、'1' 强制中转
 *  AIDOU_RELAY_SEG         设为 1 时分片也经本地中转转发（默认 0：分片 CDN 全 UA 200 且 CORS *，直接连 CDN 更快）
 *  AIDOU_RELAY_PORT        中转监听端口，默认 10010（设为 0 用随机端口）
 *  AIDOU_RELAY_HOST        中转监听地址，默认 0.0.0.0
 *  AIDOU_RELAY_BASE        中转对外基地址（端口映射/反代用），例如 http://relay.lan:10010
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/爱豆.js

let OmniBox;
try {
  OmniBox = require('omnibox_sdk');
} catch (_) {
  OmniBox = {
    log(l, m) { console.log(`[${l}] ${m}`); },
    request: null,
  };
}

let runner;
try {
  runner = require('spider_runner');
} catch (_) {
  runner = { run() {} };
}

const https = require('https');
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');
const os = require('os');

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

const SITE_API = (process.env.W18_AIDA5_BUZZ_API || 'https://w18.aida5.buzz').replace(/\/+$/, '');
const SCRIPT_VERSION = '1.6.9';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
// 站点按 UA 分流：移动 UA 全站 404（含 /api/m3u8/），curl/okhttp/Java 类 UA 被挂起。
// 宿主网页播放器用浏览器自己的 UA 拉清单，脚本改不了，只能由脚本本地中转（服务端用桌面 UA 取）。
const RELAY_SETTING = String(process.env.AIDOU_RELAY ?? process.env.AIDOU_M3U8_RELAY ?? '').trim();
const RELAY_PORT = Number(process.env.AIDOU_RELAY_PORT || 10010);
const RELAY_LISTEN_HOST = String(process.env.AIDOU_RELAY_HOST || '').trim() || '0.0.0.0';
const RELAY_PUBLIC_BASE = String(process.env.AIDOU_RELAY_BASE || '').trim().replace(/\/+$/, '');
const DEFAULT_TIMEOUT = Number(process.env.AIDOU_TIMEOUT || 15000);
// 封面链路专属参数：站点封面是「字节反转的 JPEG」，需单独走二进制抓取 + 反转，
// 与 API 请求（AIDOU_TIMEOUT）不是同一条链路，故独立配置，且默认并发受限避免拖慢首屏。
const COVER_TIMEOUT = Number(process.env.AIDOU_COVER_TIMEOUT || 8000);
const COVER_CONCURRENCY = Number(process.env.AIDOU_COVER_CONCURRENCY || 6);
const COVER_DISABLE = process.env.AIDOU_COVER_DISABLE === '1';

const CATEGORIES = [
  { type_id: '1', type_name: '国产' },
  { type_id: '5', type_name: '传媒' },
  { type_id: '2', type_name: '日韩' },
  { type_id: '3', type_name: '欧美' },
  { type_id: '4', type_name: '动漫' },
  { type_id: '6', type_name: '免费' },
];

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.type_id, c.type_name]));

function randStr(s) {
  return String(s).split('').reverse().join('');
}

function getRsaKey(t) {
  return randStr(String(t * 299) + '1');
}

function aesEncrypt(dataStr, t) {
  const keyStr = getRsaKey(t);
  const key = Buffer.from(keyStr, 'latin1');
  const cipher = crypto.createCipheriv(`aes-${key.length * 8}-cbc`, key, key);
  let enc = cipher.update(dataStr, 'utf8', 'base64');
  enc += cipher.final('base64');
  return enc;
}

function aesDecrypt(encStr, t) {
  const keyStr = getRsaKey(t);
  const key = Buffer.from(keyStr, 'latin1');
  const decipher = crypto.createDecipheriv(`aes-${key.length * 8}-cbc`, key, key);
  let dec = decipher.update(encStr, 'base64', 'utf8');
  dec += decipher.final('utf8');
  return dec;
}

function requestViaNode(urlStr, options = {}, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 4) return reject(new Error(`redirect loop: ${urlStr}`));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const bodyBuf = options.body ? Buffer.from(options.body) : null;
    const headers = Object.assign({
      'User-Agent': DESKTOP_UA,
      'Referer': `${u.origin}/`,
      'Origin': u.origin,
      'X-Requested-With': 'XMLHttpRequest',
      'Accept': 'application/json, text/javascript, */*; q=0.01',
      'Accept-Encoding': 'gzip, deflate, br',
    }, options.headers || {});
    if (bodyBuf) headers['Content-Length'] = String(bodyBuf.length);

    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: options.method || 'GET',
      headers,
      timeout: options.timeout || DEFAULT_TIMEOUT,
    }, (res) => {
      const status = res.statusCode || 200;
      // 跟随重定向（301/302/303/307/308），修复站点跳转到可达镜像导致 body 为空、首页加载失败
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, u.href).href;
        return resolve(requestViaNode(nextUrl, options, redirectCount + 1));
      }

      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const encoding = (res.headers['content-encoding'] || '').toLowerCase();
        const finish = (body) => resolve({ statusCode: status, headers: res.headers, body });
        if (encoding === 'gzip') {
          zlib.gunzip(raw, (e, buf) => e ? finish(raw.toString('utf8')) : finish(buf.toString('utf8')));
        } else if (encoding === 'deflate') {
          zlib.inflate(raw, (e, buf) => e ? finish(raw.toString('utf8')) : finish(buf.toString('utf8')));
        } else if (encoding === 'br') {
          zlib.brotliDecompress(raw, (e, buf) => e ? finish(raw.toString('utf8')) : finish(buf.toString('utf8')));
        } else {
          finish(raw.toString('utf8'));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

// 二进制抓取：与 requestViaNode 不同，这里必须保留原始 Buffer，不能 toString('utf8')，
// 否则反转封面字节会被破坏。用于站点把 JPEG 整段反转后伪装成 .ttf 的封面。
function fetchBinary(urlStr, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 4) return reject(new Error(`cover redirect loop: ${urlStr}`));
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
        'User-Agent': DESKTOP_UA,
        'Referer': `${SITE_API}/`,
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
      },
      timeout: COVER_TIMEOUT,
    }, (res) => {
      const status = res.statusCode || 200;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, u.href).href;
        return resolve(fetchBinary(nextUrl, redirectCount + 1));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const encoding = (res.headers['content-encoding'] || '').toLowerCase();
        const finish = (buf) => resolve({ statusCode: status, body: buf });
        if (encoding === 'gzip') zlib.gunzip(raw, (e, x) => finish(e ? raw : x));
        else if (encoding === 'deflate') zlib.inflate(raw, (e, x) => finish(e ? raw : x));
        else if (encoding === 'br') zlib.brotliDecompress(raw, (e, x) => finish(e ? raw : x));
        else finish(raw);
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('cover timeout')));
    req.end();
  });
}

// 站点封面 = 整段字节反转的 JPEG（前端 Boot.getCover: Uint8Array(e).reverse()）。
// 反转后校验 FFD8FF...FFD9，再产出 data URI 让宿主直接渲染，避免 .ttf 被当字体忽略。
function reverseCoverToDataUri(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return '';
  const reversed = Buffer.from(buf).reverse();
  const isJpeg = reversed[0] === 0xff && reversed[1] === 0xd8 && reversed[2] === 0xff;
  if (isJpeg) return `data:image/jpeg;base64,${reversed.toString('base64')}`;
  // 未被反转（本来就是正常图片）则原样返回，兼容站点后续改回直链
  const alreadyJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50;
  if (alreadyJpeg) return `data:image/jpeg;base64,${buf.toString('base64')}`;
  if (isPng) return `data:image/png;base64,${buf.toString('base64')}`;
  return '';
}

// 进程内缓存：同一封面 URL 在 home/category/search/detail 反复出现时只抓一次
const coverCache = new Map();

async function resolveCover(url) {
  if (!url || COVER_DISABLE) return url || '';
  if (coverCache.has(url)) return coverCache.get(url);
  try {
    const res = await fetchBinary(url);
    if (res.statusCode !== 200 || !res.body || !res.body.length) {
      coverCache.set(url, url);
      return url;
    }
    const dataUri = reverseCoverToDataUri(res.body);
    const out = dataUri || url;
    coverCache.set(url, out);
    return out;
  } catch (e) {
    await OmniBox.log('info', `[cover] 抓取失败 ${url}: ${e.message}`);
    coverCache.set(url, url);
    return url;
  }
}

// 限并发批量解析封面，失败不阻塞列表主链路
async function resolveCovers(list) {
  if (COVER_DISABLE || !Array.isArray(list) || !list.length) return list;
  const tasks = [];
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
  const n = Math.min(COVER_CONCURRENCY, list.length);
  for (let i = 0; i < n; i++) tasks.push(worker());
  await Promise.all(tasks);
  return list;
}

// 镜像容灾：主站 w18 子域可能轮换，主站不可达时自动切换到备用镜像
const INITIAL_MIRRORS = (() => {
  const custom = (process.env.AIDOU_MIRRORS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return Array.from(new Set([SITE_API, ...custom]));
})();
let activeMirrors = [...INITIAL_MIRRORS];

async function unifiedRequest(url, options = {}) {
  if (typeof OmniBox?.request === 'function') {
    try {
      const res = await OmniBox.request(url, options);
      if (res && res.statusCode) return res;
    } catch (_) {}
  }
  return requestViaNode(url, options);
}

async function unifiedRequestWithFailover(url, options = {}) {
  const seen = new Set();
  for (const base of activeMirrors) {
    if (seen.has(base)) continue;
    seen.add(base);
    let target;
    try {
      const u = new URL(url);
      target = url.replace(/^https?:\/\/[^/]+/, base);
    } catch (_) {
      target = url;
    }
    try {
      // 优先走原生 node 请求：实测 OmniBox.request 在 POST /awsapi 时会改写 body/Content-Type，
      // 导致 Spring 后端返回 code:500「查询异常」；原生 https 直发已验证 200。
      const res = await requestViaNode(target, options);
      if (res && (res.statusCode === 200 || res.statusCode === 302 || res.statusCode === 301)) {
        // 把成功主机置顶，后续复用
        activeMirrors = [base, ...activeMirrors.filter((m) => m !== base)];
        return res;
      }
      await OmniBox.log('info', `[net] ${base} 返回 status=${res?.statusCode}，尝试下一个镜像`);
    } catch (e) {
      await OmniBox.log('error', `[net] ${base} 原生请求失败: ${e.message}，尝试 SDK 兜底`);
      // 兜底：原生直连被沙箱限制时，退回 SDK 请求
      try {
        if (typeof OmniBox?.request === 'function') {
          const sdkRes = await OmniBox.request(target, options);
          if (sdkRes && (sdkRes.statusCode === 200 || sdkRes.statusCode === 302 || sdkRes.statusCode === 301)) {
            activeMirrors = [base, ...activeMirrors.filter((m) => m !== base)];
            return sdkRes;
          }
        }
      } catch (_) {}
    }
  }
  // 所有镜像都失败，最后再直连一次原始 url，让错误正常抛出
  return requestViaNode(url, options);
}

function cleanParams(params = {}) {
  const clean = {};
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') clean[k] = v;
  }
  return clean;
}

async function awsApi(path, params) {
  const t = Date.now();
  const dataStr = JSON.stringify(cleanParams(params));
  const md5Param = parseInt(randStr(String(parseInt(t * 177)) + '1')).toString(16);
  const encData = aesEncrypt(dataStr, t);
  const body = `data=${encodeURIComponent(encData)}`;
  const url = `${SITE_API}/awsapi${path}?md5=${md5Param}`;

  const res = await unifiedRequestWithFailover(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (res.statusCode !== 200) throw new Error(`HTTP ${res.statusCode}`);
  let json;
  try { json = JSON.parse(res.body || '{}'); } catch (e) { throw new Error('JSON parse error'); }
  if (json.code !== 200) throw new Error(`API ${json.code}: ${json.message || ''}`);
  if (!json.data) return json;
  const dec = aesDecrypt(json.data, t);
  try { json.data = JSON.parse(dec); } catch (_) { json.data = dec; }
  return json;
}

function mapVod(v) {
  const typeId = String(v.typeId || v.type_id || '');
  const typeName = CATEGORY_MAP[typeId] || String(v.typeName || v.type_name || '');
  return {
    vod_id: String(v.vodId || v.id || ''),
    vod_name: String(v.vodName || v.name || ''),
    vod_pic: String(v.vodPic || ''),
    type_id: typeId,
    type_name: typeName,
    vod_remarks: String(v.vodDuration || v.vodRemarks || v.vod_remarks || ''),
    vod_year: String(v.vodYear || v.vod_year || ''),
    vod_douban_score: '',
  };
}

function wrapList(page, pagecount, total, limit, list, extra = {}) {
  const p = Number(page) || 1;
  const pc = Number(pagecount) || 0;
  const t = Number(total) || 0;
  const l = Number(limit) || list.length || 20;
  return {
    code: 1,
    msg: '数据列表',
    // 宿主 Go 结构体 SpiderCategoryResponse 的 page / limit 均为 int，
    // 这里必须是数值，输出字符串会导致 json: cannot unmarshal string into ... of type int。
    page: p,
    pagecount: pc,
    limit: l,
    total: t,
    list,
    ...extra,
  };
}

async function home(params, context) {
  try {
    await OmniBox.log('info', '[home] start');
    const data = await awsApi('/vod/search.php', {
      by: 'vod_hits',
      order: 'desc',
      page: 1,
      size: 24,
      extypes: '6',
    });
    const rows = (data.data && data.data.rows) || [];
    const classes = CATEGORIES.map((c) => ({ type_id: c.type_id, type_name: c.type_name }));
    const list = await resolveCovers(rows.map(mapVod));
    await OmniBox.log('info', `[home] got ${list.length} 条，封面已解析`);
    return {
      class: classes,
      class_list: classes,
      list,
    };
  } catch (e) {
    await OmniBox.log('error', `[home] ${e.message}`);
    const classes = CATEGORIES.map((c) => ({ type_id: c.type_id, type_name: c.type_name }));
    return { class: classes, class_list: classes, list: [] };
  }
}

async function category(params, context) {
  try {
    const p = params || {};
    const categoryId = String(p.categoryId || p.id || p.type_id || p.tid || p.t || '1');
    const page = Number(p.page || p.pg || 1);
    await OmniBox.log('info', `[category] id=${categoryId} page=${page} params=${JSON.stringify(p)}`);

    const queryParams = {
      type: categoryId,
      by: 'vod_time',
      order: 'desc',
      page: page,
      size: 24,
    };
    if (categoryId !== '6') queryParams.extypes = '6';

    const data = await awsApi('/vod/search.php', queryParams);
    const d = (data && data.data) || {};
    const rows = d.rows || [];
    const total = Number(d.total) || 0;
    const size = Number(d.size) || 24;
    const pagecount = size > 0 ? Math.ceil(total / size) : 0;
    const list = await resolveCovers(rows.map(mapVod));

    await OmniBox.log('info', `[category] id=${categoryId} got ${list.length} total=${total} pagecount=${pagecount}`);
    if (list[0]) await OmniBox.log('info', `[category] sample: ${list[0].vod_name} 封面=${list[0].vod_pic.slice(0, 40)}`);

    return wrapList(page, pagecount, total, size, list);
  } catch (e) {
    await OmniBox.log('error', `[category] ${e.message}`);
    return wrapList(1, 0, 0, 24, []);
  }
}

async function detail(params, context) {
  try {
    const p = params || {};
    const videoId = String(p.videoId || p.id || p.vod_id || p.ids || '');
    await OmniBox.log('info', `[detail] id=${videoId}`);
    if (!videoId) return { list: [] };

    const data = await awsApi('/vod/info.php', { id: videoId });
    const v = (data && data.data) || {};

    const playUrl = String(v.vodPlayUrl || '');
    const token = String(v.token || '');
    // 实测：vodPlayServer(ws1.lczzyr.top) 已失效 404；真实 m3u8 在主站 SITE_API + /api/m3u8/{code}.m3u8。
    // 优先主站绝对路径，token 作为兼容参数附在后；若将来站点恢复独立播放域，可用 AIDOU_PLAY_HOST 覆盖。
    const playHost = (process.env.AIDOU_PLAY_HOST || SITE_API).replace(/\/+$/, '');
    const buildPlay = (host) => {
      if (!playUrl) return '';
      let full;
      if (/^https?:\/\//i.test(playUrl)) full = playUrl;
      else full = `${host}/${playUrl.replace(/^\/+/, '')}`;
      if (token) full += (full.includes('?') ? '&' : '?') + `token=${encodeURIComponent(token)}`;
      return full;
    };
    const fullPlay = buildPlay(playHost);
    const typeId = String(v.typeId || v.type_id || '');
    const fromName = String(v.vodPlayFrom || '默认');

    const picUrl = String(v.vodPic || '');
    const vodPic = await resolveCover(picUrl);
    await OmniBox.log('info', `[detail] playHost=${playHost} fullPlay=${fullPlay} 封面=${vodPic ? vodPic.slice(0, 30) : '空'}`);

    const vod = {
      vod_id: String(v.vodId || videoId),
      vod_name: String(v.vodName || ''),
      vod_pic: vodPic,
      vod_content: String(v.vodTag || ''),
      vod_director: '',
      vod_actor: '',
      vod_area: '',
      vod_year: String(v.vodTime || '').slice(0, 4),
      vod_remarks: String(v.vodDuration || ''),
      vod_douban_score: '',
      type_name: CATEGORY_MAP[typeId] || '',
      vod_play_from: fullPlay ? fromName : '',
      vod_play_url: fullPlay ? `播放$${fullPlay}` : '',
      vod_play_sources: fullPlay ? [{
        name: fromName,
        episodes: [{ name: '播放', playId: fullPlay }],
      }] : [],
    };

    return { list: [vod] };
  } catch (e) {
    await OmniBox.log('error', `[detail] ${e.message}`);
    return { list: [] };
  }
}

async function search(params, context) {
  try {
    const p = params || {};
    const keyword = String(p.keyword || p.wd || p.key || '');
    const page = Number(p.page || p.pg || 1);
    await OmniBox.log('info', `[search] kw=${keyword} page=${page}`);

    const data = await awsApi('/vod/search.php', {
      keyword: keyword,
      by: 'vod_time',
      order: 'desc',
      page: page,
      size: 24,
    });
    const d = (data && data.data) || {};
    const rows = d.rows || [];
    const total = Number(d.total) || 0;
    const size = Number(d.size) || 24;
    const pagecount = size > 0 ? Math.ceil(total / size) : 0;

    const list = await resolveCovers(rows.map(mapVod));
    await OmniBox.log('info', `[search] kw=${keyword} got ${list.length}`);
    return wrapList(page, pagecount, total, size, list);
  } catch (e) {
    await OmniBox.log('error', `[search] ${e.message}`);
    return wrapList(1, 0, 0, 24, []);
  }
}

// ============ 本地 m3u8 中转（修复「视频加载不出来」） ============
// 站点按 UA 分流（实测 w18.aida5.buzz，2026-12）：
//   - 移动 UA（Android/iOS/Safari Mobile/Android Firefox/Dalvik）→ 全站 404（首页和 /api/m3u8/ 都 404）
//   - curl/Wget/okhttp/Java/Apache-HttpClient → 挂起不返回（tarpit 超时）
//   - 桌面浏览器 / ExoPlayer / AppleCoreMedia / VLC / Lavf / Go-http-client / 空 UA → 200
// 宿主网页播放器（hls.js 等）用浏览器自己的 UA 拉清单，脚本改不了，只能在脚本内起本地 HTTP 中转：
//   播放器 → http://<宿主主机名>:10010/aidou/m3u8?u=<base64url(真实 m3u8)>  → 脚本用桌面 UA 去取 → 回发
// 分片地址（v1.passtorch.art/*.pdf，标准 TS 流）不做 UA 校验，保持绝对 URL 由播放器直连，无需中转。

let relayServer = null;
let relayListening = null;
let relayPort = RELAY_PORT;

function logAsync(level, message) {
  try {
    const r = OmniBox.log(level, message);
    if (r && typeof r.catch === 'function') r.catch(() => {});
  } catch (_) {}
}

function detectLanIp() {
  try {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const ni of nets[name] || []) {
        if (ni && ni.family === 'IPv4' && !ni.internal) return ni.address;
      }
    }
  } catch (_) {}
  return '127.0.0.1';
}

function clientUaOf(context) {
  const h = context && context.headers;
  if (h) {
    const v = h['user-agent'] || h['User-Agent'] || h['User-agent'] || h.ua;
    if (v) return String(v);
  }
  if (context && context.userAgent) return String(context.userAgent);
  if (context && context.ua) return String(context.ua);
  return '';
}

function relayDecision(context) {
  const s = RELAY_SETTING.toLowerCase();
  if (s === '0' || s === 'off' || s === 'false' || s === 'no') return { relay: false, reason: 'env-off' };
  if (s === '1' || s === 'on' || s === 'true' || s === 'yes') return { relay: true, reason: 'env-on' };
  const ua = clientUaOf(context);
  // 上游 /api/m3u8/*.m3u8 与 KEY .php 对含 iPhone/Android/AppleCoreMedia 等移动系统标识的 UA 一律 404，
  // 这些客户端的播放器又无法自定义 UA（浏览器 UA 不可改，AVPlayer UA 固定）→ 必须走本地中转拉清单与 KEY。
  if (/iPhone|iPad|iPod|Android|Mobile|HarmonyOS|AppleCoreMedia|stagefright|Dalvik|Windows Phone|Opera Mini/i.test(ua)) {
    return { relay: true, reason: 'ua-blocked-upstream' };
  }
  // 桌面浏览器 Chrome/Firefox/Safari(Mac)、ExoPlayer、VLC、mpv、CFNetwork、QuickTime 等 UA 上游 m3u8/KEY 均 200，
  // 且上游对带 Origin 的跨域请求回显 ACAO，直链 + 空 header 即可直连播放（无需本地端口，避开 proxy-play）。
  return { relay: false, reason: ua ? 'ua-direct-ok' : 'ua-unknown-direct' };
}

function relayBaseFor(context) {
  if (RELAY_PUBLIC_BASE) return RELAY_PUBLIC_BASE;
  let hostname = '';
  if (context && context.baseURL) {
    try { hostname = new URL(context.baseURL).hostname; } catch (_) {}
  }
  const h = context && context.headers;
  if (!hostname && h) {
    const host = String(h['x-forwarded-host'] || h.host || h.Host || '').split(',')[0].trim();
    hostname = host.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1');
  }
  if (!hostname || hostname === 'localhost' || hostname === '0.0.0.0') hostname = detectLanIp();
  return `http://${hostname.includes(':') ? '[' + hostname + ']' : hostname}:${relayPort}`;
}

function relayUrlFor(m3u8Url, context) {
  const b64 = Buffer.from(m3u8Url, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${relayBaseFor(context)}/aidou/m3u8?u=${b64}`;
}

function fetchPlaylistText(m3u8Url, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 4) return reject(new Error('playlist redirect loop'));
    let u;
    try { u = new URL(m3u8Url); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': DESKTOP_UA,
        'Accept': '*/*',
        'Accept-Encoding': 'identity',
        'Referer': `${u.origin}/`,
      },
      timeout: Math.max(DEFAULT_TIMEOUT, 15000),
    }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, u.href).href;
        return resolve(fetchPlaylistText(next, redirectCount + 1));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        const done = (buf) => resolve({
          status,
          text: buf.toString('utf8'),
          bytes: buf.length,
          contentType: String(res.headers['content-type'] || ''),
        });
        if (enc === 'gzip') zlib.gunzip(raw, (e, x) => done(e ? raw : x));
        else if (enc === 'deflate') zlib.inflate(raw, (e, x) => done(e ? raw : x));
        else if (enc === 'br') zlib.brotliDecompress(raw, (e, x) => done(e ? raw : x));
        else done(raw);
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('playlist timeout')));
    req.end();
  });
}

// 站点清单里的坑（复核 71843/72099）：
//   #EXT-X-KEY:METHOD=AES-128,URI="/api/m3u8/md5/<hash>.php"   ← 相对 URI
//   且没有 IV=...（规范说默认 IV = 媒体序号，但有的播放器不实现这条）
// 这里把清单规范化：URI 绝对化、给每个分片补显式 IV、分片改指本地中转（可选）。
const RELAY_SEGMENTS = /^(1|on|true|yes)$/i.test(String(process.env.AIDOU_RELAY_SEG || ''));
const b64url = (v) => Buffer.from(String(v), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (v) => Buffer.from(String(v).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').trim();

function normalizePlaylist(text, baseUrl, relayBase, proxySegments) {
  try {
    const rawLines = String(text || '').split(/\r?\n/);
    let seq = 0;
    for (const line of rawLines) {
      const m = /^#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(line.trim());
      if (m) seq = parseInt(m[1], 10) || 0;
    }
    const absUri = (uri) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(uri)) return uri;
      try { return new URL(uri, baseUrl).href; } catch (_) { return uri; }
    };
    // KEY 一律走中转（中转用桌面 UA 去拉，移动端 UA 拉上游 KEY 必 404）
    const keyUriFor = (uri) => {
      const abs = absUri(uri);
      if (relayBase && /^https?:\/\//i.test(abs)) return `${relayBase}/aidou/key?u=${b64url(abs)}`;
      return abs;
    };
    const out = [];
    let pendingKey = null;
    let idx = 0;
    for (const line of rawLines) {
      const l = line.trim();
      if (!l) continue;
      if (l.startsWith('#EXT-X-KEY')) {
        const keyLine = l.replace(/URI="([^"]+)"/g, (m, uri) => `URI="${keyUriFor(uri)}"`);
        if (/METHOD=AES-128/i.test(keyLine) && !/\bIV=0x[0-9a-f]/i.test(keyLine)) {
          pendingKey = keyLine; // 缺 IV → 改到每个分片前带序号 IV 输出
          continue;
        }
        out.push(keyLine);
        continue;
      }
      if (l.startsWith('#')) {
        // 其余标签（如 EXT-X-MAP）URI 绝对化，指向 CDN 直连（ACAO * 且不校验 UA）
        out.push(l.replace(/URI="([^"]+)"/g, (m, uri) => `URI="${absUri(uri)}"`));
        continue;
      }
      const abs = absUri(l);
      if (pendingKey) {
        const ivHex = (seq + idx).toString(16).padStart(32, '0');
        out.push(`${pendingKey},IV=0x${ivHex}`);
      }
      let seg = abs;
      if (proxySegments && relayBase && /^https?:\/\//i.test(abs)) {
        seg = `${relayBase}/aidou/seg?u=${b64url(abs)}`;
      }
      out.push(seg);
      idx++;
    }
    return out.join('\n') + '\n';
  } catch (_) {
    return text;
  }
}

// 直链前轻量探一次清单：只有「相对 URI / 缺 IV」才判定需要走中转。
async function inspectPlaylist(m3u8Url) {
  try {
    const r = await fetchPlaylistText(m3u8Url);
    if (r.status !== 200) return { need: false, why: `status-${r.status}`, segs: 0 };
    const lines = String(r.text || '').split(/\r?\n/);
    let relUri = false, noIv = false, segs = 0;
    for (const raw of lines) {
      const l = raw.trim();
      if (!l) continue;
      if (l.startsWith('#EXT-X-KEY')) {
        const m = /URI="([^"]+)"/.exec(l);
        if (m && !/^[a-z][a-z0-9+.-]*:/i.test(m[1]) && !m[1].startsWith('//')) relUri = true;
        if (/METHOD=AES-128/i.test(l) && !/\bIV=0x[0-9a-f]/i.test(l)) noIv = true;
        continue;
      }
      if (l.startsWith('#')) continue;
      segs++;
      if (!/^[a-z][a-z0-9+.-]*:/i.test(l) && !l.startsWith('//')) relUri = true;
    }
    const why = [relUri ? 'rel-uri' : '', noIv ? 'no-iv' : ''].filter(Boolean).join('+');
    return { need: relUri || noIv, why, segs };
  } catch (e) {
    return { need: false, why: `err:${e.message}`, segs: 0 };
  }
}

function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h === '::') return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^169\.254\./.test(h) || /^f[cd]/i.test(h) || /^fe80/i.test(h)) return true;
  return false;
}

// 分片流式转发：透传 Range / Content-Length / Content-Range，CT 统一成 video/mp2t。
function streamSegment(req, res, tu, cors) {
  const isHttps = tu.protocol === 'https:';
  const client = isHttps ? https : http;
  const headers = {
    'User-Agent': DESKTOP_UA,
    'Accept': '*/*',
    'Accept-Encoding': 'identity',
    'Referer': `${tu.origin}/`,
  };
  if (req.headers && req.headers.range) headers['Range'] = req.headers.range;
  const up = client.request({
    protocol: tu.protocol,
    hostname: tu.hostname,
    port: tu.port || (isHttps ? 443 : 80),
    path: tu.pathname + tu.search,
    method: req.method === 'HEAD' ? 'HEAD' : 'GET',
    headers,
    timeout: 30000,
  }, (upRes) => {
    const h = upRes.headers || {};
    const out = Object.assign({
      'Content-Type': 'video/mp2t',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    }, cors);
    if (h['content-length']) out['Content-Length'] = h['content-length'];
    if (h['content-range']) out['Content-Range'] = h['content-range'];
    try {
      res.writeHead(upRes.statusCode || 200, out);
    } catch (_) {
      try { upRes.resume(); } catch (_) {}
      return;
    }
    if (req.method === 'HEAD') {
      try { upRes.resume(); } catch (_) {}
      try { res.end(); } catch (_) {}
      return;
    }
    upRes.pipe(res);
    upRes.on('error', () => { try { res.destroy(); } catch (_) {} });
  });
  up.on('timeout', () => up.destroy(new Error('segment timeout')));
  up.on('error', (e) => {
    logAsync('error', `[relay] seg failed: ${e.message}`);
    try { if (!res.headersSent) res.writeHead(502, Object.assign({ 'Content-Type': 'text/plain' }, cors)); } catch (_) {}
    try { res.end('seg error'); } catch (_) {}
  });
  if (res && typeof res.on === 'function') {
    res.on('close', () => { try { if (!res.writableEnded) up.destroy(); } catch (_) {} });
  }
  up.end();
}


// 通用上游二进制抓取（清单/KEY 共用；强制桌面 UA + 身份 Referer，跟随 3xx ≤4，identity 编码避免解压歧义）
function fetchUpstreamBuffer(urlStr, redirectCount = 0, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 4) return reject(new Error('upstream redirect loop'));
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
        'User-Agent': DESKTOP_UA,
        'Accept': '*/*',
        'Accept-Encoding': 'identity',
        'Referer': `${u.origin}/`,
      },
      timeout: timeoutMs,
    }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, u.href).href;
        return resolve(fetchUpstreamBuffer(next, redirectCount + 1, timeoutMs));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status, buf, bytes: buf.length, contentType: String(res.headers['content-type'] || '') });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('upstream timeout')));
    req.end();
  });
}

const relayKeyCache = new Map(); // absKeyUrl -> { buf, ts }
function isAllowedKeyHost(hostname) {
  const hn = String(hostname || '').toLowerCase();
  if (!hn || isPrivateHost(hn)) return false;
  if (hn === 'aida5.buzz' || hn.endsWith('.aida5.buzz')) return true;
  const allowed = new Set();
  try { allowed.add(new URL((process.env.AIDOU_PLAY_HOST || SITE_API).replace(/\/+$/, '')).hostname.toLowerCase()); } catch (_) {}
  for (const m of activeMirrors) {
    try { allowed.add(new URL(m).hostname.toLowerCase()); } catch (_) {}
  }
  return allowed.has(hn);
}

async function handleRelayRequest(req, res) {
  // 回显 Origin（含 ACAC）→ 宿主播放器即便带 cookie 模式也能过 CORS；无 Origin 回 *
  const origin = String((req.headers && req.headers.origin) || '');
  const cors = origin
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Vary': 'Origin' }
    : { 'Access-Control-Allow-Origin': '*' };
  Object.assign(cors, {
    'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
    'Access-Control-Allow-Headers': String((req.headers && req.headers['access-control-request-headers']) || 'range, content-type, accept, origin'),
    'Access-Control-Expose-Headers': 'content-type, content-length, accept-ranges, content-range',
  });
  const reply = (status, body, extra) => {
    try {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body || ''), 'utf8');
      res.writeHead(status, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, cors, extra || {}));
      if (req.method === 'HEAD') res.end(); else res.end(buf);
    } catch (_) {}
  };
  let u;
  try { u = new URL(req.url || '/', 'http://localhost'); } catch (_) { u = new URL('http://localhost/'); }
  if (u.pathname === '/aidou/health') return reply(200, 'aidou-ok', { 'Cache-Control': 'no-store' });
  if (req.method === 'OPTIONS') {
    try { res.writeHead(204, cors); res.end(); } catch (_) {}
    return;
  }
  // 分片转发（/aidou/seg?u=base64url(绝对分片地址)）
  if (u.pathname === '/aidou/seg') {
    let target = '';
    try {
      const raw = String(u.searchParams.get('u') || '').trim();
      if (raw) target = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').trim();
    } catch (_) {}
    if (!target) return reply(400, 'missing u');
    let tu;
    try { tu = new URL(target); } catch (_) { return reply(400, 'bad u'); }
    if (!/^https?:$/.test(tu.protocol) || isPrivateHost(tu.hostname)) return reply(403, 'forbidden');
    return streamSegment(req, res, tu, cors);
  }
  // AES 密钥转发（/aidou/key?u=base64url(密钥绝对地址)）：移动端 UA 直连上游 KEY 必 404，由中转用桌面 UA 拉取并缓存
  if (u.pathname === '/aidou/key') {
    const target = fromB64url(u.searchParams.get('u') || '');
    if (!target) return reply(400, 'missing u');
    let tu;
    try { tu = new URL(target); } catch (_) { return reply(400, 'bad u'); }
    if (!/^https?:$/.test(tu.protocol) || !isAllowedKeyHost(tu.hostname)) return reply(403, 'forbidden');
    try {
      const now = Date.now();
      let ent = relayKeyCache.get(tu.href);
      if (!ent || now - ent.ts > 30 * 60 * 1000) {
        const r = await fetchUpstreamBuffer(tu.href, 0, 10000);
        if (r.status !== 200 || !r.buf || r.buf.length < 16 || r.buf.length > 64) {
          logAsync('info', `[relay] key upstream=${r.status} bytes=${r.bytes} url=${tu.href.slice(0, 110)}`);
          return reply(502, `key upstream ${r.status}`, { 'Cache-Control': 'no-store' });
        }
        ent = { buf: r.buf, ts: now };
        if (relayKeyCache.size > 512) relayKeyCache.clear();
        relayKeyCache.set(tu.href, ent);
      }
      return reply(200, ent.buf, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(ent.buf.length),
        'Cache-Control': 'public, max-age=3600',
      });
    } catch (e) {
      logAsync('error', `[relay] key failed: ${e.message}`);
      return reply(502, 'key error', { 'Cache-Control': 'no-store' });
    }
  }
  if (u.pathname !== '/aidou/m3u8') return reply(404, 'not found');
  let target = '';
  try {
    const raw = String(u.searchParams.get('u') || '').trim();
    if (raw) target = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').trim();
  } catch (_) {}
  if (!target) return reply(400, 'missing u');
  let tu;
  try { tu = new URL(target); } catch (_) { return reply(400, 'bad u'); }

  // 只中转本站 /api/m3u8/，避免变成开放代理
  const hn = tu.hostname.toLowerCase();
  if (!/^https?:$/.test(tu.protocol) || !tu.pathname.startsWith('/api/m3u8/') || !isAllowedKeyHost(hn)) {
    return reply(403, 'forbidden');
  }

  try {
    const r = await fetchPlaylistText(tu.href);
    if (r.status !== 200) {
      logAsync('info', `[relay] upstream=${r.status} bytes=${r.bytes} url=${tu.href.slice(0, 110)}`);
      return reply(502, `upstream ${r.status}`, { 'Cache-Control': 'no-store' });
    }
    // KEY 统一改指本中转 /aidou/key（避开移动端 UA 拉 KEY 404）并补显式 IV；
    // 分片默认保留 CDN 绝对地址直连（分片全 UA 200 且 ACAO *，不走中转省带宽、少一层转发），
    // relayBase 优先取请求自身的 Host（客户端既然能访问到清单，就一定能访问到同 Host 的 KEY 地址）。
    const reqHost = String((req.headers && req.headers.host) || '').trim();
    const relayBase = reqHost ? `http://${reqHost}` : (RELAY_PUBLIC_BASE || `http://127.0.0.1:${relayPort}`);
    const text = normalizePlaylist(r.text, tu.href, relayBase, RELAY_SEGMENTS);
    const body = Buffer.from(text, 'utf8');
    const segs = (text.match(/^[a-z]+:\/\/[^\n]+$/gim) || []).length;
    const keyUris = (text.match(/\/aidou\/key\?u=/g) || []).length;
    logAsync('info', `[relay] m3u8 ok status=${r.status} bytes=${body.length} segs=${segs} keyRefs=${keyUris} segRelay=${RELAY_SEGMENTS ? 1 : 0} base=${relayBase}`);
    try {
      res.writeHead(200, Object.assign({
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      }, cors));
      if (req.method === 'HEAD') res.end(); else res.end(body);
    } catch (_) {}
  } catch (e) {
    logAsync('error', `[relay] fetch failed: ${e.message}`);
    reply(502, `relay error: ${e.message}`, { 'Cache-Control': 'no-store' });
  }
}

function ensureRelayServer() {
  if (relayListening) return relayListening;
  relayListening = new Promise((resolve) => {
    let server;
    try {
      server = http.createServer((req, res) => {
        handleRelayRequest(req, res).catch(() => {
          try { res.writeHead(502, { 'Access-Control-Allow-Origin': '*' }); res.end('relay error'); } catch (_) {}
        });
      });
    } catch (e) {
      logAsync('error', `[relay] create server failed: ${e.message}`);
      relayListening = null;
      return resolve(null);
    }
    server.on('error', (err) => {
      logAsync('error', `[relay] listen ${RELAY_LISTEN_HOST}:${RELAY_PORT} failed: ${err.message}`);
      relayListening = null;
      resolve(null);
    });
    try {
      server.listen(RELAY_PORT, RELAY_LISTEN_HOST, () => {
        const addr = server.address();
        relayPort = (addr && typeof addr === 'object' && addr.port) || RELAY_PORT;
        relayServer = server;
        logAsync('info', `[relay] listening ${RELAY_LISTEN_HOST}:${relayPort} path=/aidou/m3u8`);
        resolve(server);
      });
    } catch (e) {
      logAsync('error', `[relay] listen failed: ${e.message}`);
      relayListening = null;
      resolve(null);
    }
  });
  return relayListening;
}

async function play(params, context) {
  try {
    const p = params || {};
    let playId = String(p.playId || p.url || p.id || '');
    await OmniBox.log('info', `[play] ${playId}`);
    if (!playId) return { parse: 0, url: '', urls: [] };

    // 归一化历史遗留 playId：老版本 detail 曾把失效的 vodPlayServer 域写进 playId，
    // 这里把非主站的 /api/m3u8/ 前缀强制切回 SITE_API，保证旧收藏/缓存也能播。
    const playHost = (process.env.AIDOU_PLAY_HOST || SITE_API).replace(/\/+$/, '');
    try {
      const u = new URL(playId);
      if (u.pathname.startsWith('/api/m3u8/') && u.origin !== playHost) {
        playId = `${playHost}${u.pathname}${u.search}`;
        await OmniBox.log('info', `[play] 归一化失效播放域 -> ${playId}`);
      }
    } catch (_) {}

    // 决策原则（v1.6.9）：
    //   1) header 恒为 {}：OmniBox 前端只在 header 非空时才把 URL 包进 /api/spider-source/proxy-play，
    //      该代理有 30s 超时、只给主清单带头，导致直链/本地中转都加载失败 → 空 header 让播放器直连。
    //   2) 上游 /api/m3u8/ 和 AES KEY 对含 iPhone/Android/AppleCoreMedia 的 UA 一律 404：
    //      这类客户端（手机浏览器/AVPlayer/安卓原生播放器）改不了自己的 UA → 走本地中转拉清单与 KEY，分片直连 CDN。
    //      桌面浏览器 / ExoPlayer / VLC / mpv / CFNetwork 等 UA 上游直接放行（且回显 Origin ACAO）→ 直接给上游 m3u8，不开端口、无预取延迟。
    let outUrl = playId;
    let mode = 'direct';
    const decision = relayDecision(context);
    let needRelay = decision.relay;
    let reason = decision.reason;
    if (needRelay && /^https?:\/\//i.test(playId)) {
      try {
        const srv = await ensureRelayServer();
        if (srv) {
          outUrl = relayUrlFor(playId, context);
          mode = 'relay';
        } else {
          await OmniBox.log('info', `[play] 中转启动失败，回退直链 (${reason})`);
          reason += '+relay-start-failed';
        }
      } catch (e) {
        await OmniBox.log('info', `[play] 中转异常，回退直链: ${e.message}`);
        reason += '+relay-err';
      }
    }
    await OmniBox.log('info', `[play] v=${SCRIPT_VERSION} mode=${mode} reason=${reason} ua=${clientUaOf(context).slice(0, 70)} url=${outUrl.slice(0, 160)}`);

    const header = {};
    return {
      parse: 0,
      jx: 0,
      flag: 'play',
      url: outUrl,
      urls: [{ name: '播放', url: outUrl }],
      header,
    };
  } catch (e) {
    await OmniBox.log('error', `[play] ${e.message}`);
    return { parse: 0, url: '', urls: [] };
  }
}
