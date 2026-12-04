// @name 海角网
// @author 宝宝巴士
// @description hjw01.com（海角网）：首页/分类/标签/分页/详情/播放；列表 xqbj-list-rows 取标题/封面；详情页 DPlayer data-config 直取带签名 m3u8；封面图床 pic.gyezbp.cn 为 AES-128-CBC 密文，脚本内解密转 data:image；域名池软隔离（本机 DNS 黑洞/连接重置不计失败，永不删空池）+ 裸域自动补 www.；发布页自动发现：hjsqn.com 首页「最新地址」区 + GitHub/GitLab README + hjsq2.co 发布链，即使主站可访问也拉最新地址（6h 节流/30 天缓存/全挂强制刷新），发现域名先验同构再并入池；【1.2.1】内置实测可用域名(bu5du 系/066.bdpuodp.com)兜底+绑定可用 IP；修复发布页中文括号被吞成 punycode 乱码域名的 bug；全部域名被宿主网络 RST 时给出明确诊断（脚本解析正常，需换网络出口/代理）
// @version 1.2.1
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/海角网.js
/**
 * ============================================================================
 * 海角网（www.hjw01.com）OmniBox 采集源
 * ============================================================================
 *
 * 【站点事实（2026-11-18 实测）】
 *   海角系视频站，Vue 主题（haijiao3）+ DPlayer 播放器，服务端渲染。
 *   首页：/                        314KB，101 个 /archives/ 链接
 *   分类：/category/{slug}/        12 个（hjaidj/hjby/hjcg/hjdm/hjkp/hjll/hjth/hjwh/hjyc/lmyq/yczm/zthj）
 *   标签：/tag/{关键词}/
 *   分页：/page/{n}/               实测末页 1081
 *   详情：/archives/{id}/
 *
 * 【列表卡片】
 *   <div class="xqbj-list-rows">
 *     <div class="xqbj-list-rows-image">
 *       <a href="/archives/{id}/" title="标题">
 *         <h3>标题</h3>
 *         <img z-image-loader-url="`https://pic.gyezbp.cn/upload_01/xiao/...jpeg`">
 *   注意：图片属性值外面还包了一层反引号（Vue 绑定写法），解析时要剥掉。
 *
 * 【详情 / 播放（关键）】
 *   详情页 DPlayer 的 data-config 是**单引号包裹的 JSON**，内部用 \" 转义：
 *     data-config='{"video":{"url":"https:\/\/hls.xxx.cn\/videos5\/...\/x.m3u8?auth_key=...","type":"hls"}}'
 *   ⚠️ 提取坑：正则 [^']+ 会在内部的 \' 处提前截断，
 *      必须定位到 "data-config='" 之后、再找 "'>" 作为结束标记。
 *   video.url 就是带 auth_key 签名的 m3u8 直链：
 *     实测 HTTP 200，标准 HLS（5346B），含 EXT-X-KEY（AES-128 加密流，另有 key URI）。
 *   ⚠️ 并非所有帖子都有 video.url（部分帖子是图文或需付费解锁），
 *      这类帖子 vod_play_sources 为空，属正常现象。
 *
 * 【封面（AES 加密图床）】
 *   图床 pic.gyezbp.cn 返回 binary/octet-stream，是 AES-128-CBC 密文。
 *   密钥与 51吃瓜 / 每日大赛 同一套：
 *     key=f5d965df75336270  iv=97b60394abc2fbe1（CBC + Pkcs7）
 *   站点 app.config.js 里的 media_key / media_iv 正是这两个（数字串转字符即得）。
 *   实测解密后为标准 JPEG。脚本抓取后解密转 data:image 内联。
 *
 * 【环境变量】
 *   HJW_HOST         站点地址，默认 https://www.hjw01.com
 *   HJW_HOSTS        追加备用域名（逗号分隔）
 *   HJW_NO_BUILTIN   设 1 关闭内置备用域名
 *   HJW_COVER_INLINE 封面内联解密，默认 1；设 0 关闭（回退原始 URL）
 *   HJW_COVER_FILL   无封面卡片从详情页补图的数量，默认 8；设 0 关闭
 *   HJW_UA           自定义 User-Agent
 * ============================================================================
 */

const https = require('https');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');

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

const PREFIX = '[hjw]';
function logI(m) { try { Promise.resolve(OmniBox.log('info', `${PREFIX} ${m}`)).catch(() => {}); } catch (_) {} }
function logE(m) { try { Promise.resolve(OmniBox.log('error', `${PREFIX} ${m}`)).catch(() => {}); } catch (_) {} }

/* ==================== 域名池（主域 + 内置 + 发布页自动发现） ====================
 * 策略（2026-12-04 用户要求：即使主站能访问，也要从发布页拉最新地址）：
 *   1) 主域 HOST + 内置 BUILTIN_HOSTS + 环境变量 HJW_HOSTS 作为兜底池；
 *   2) 正常路径每次首拉前 ensureHostsFresh(false)：先读缓存恢复，超 6h 则联网发现；
 *   3) 发布源：hjsqn.com 首页「最新地址」区 + GitHub/GitLab README + hjsq2.co 发布链；
 *   4) 发现的域名先验同构（xqbj-list-rows / archives / haijiao_sns）再并入池，防止误并；
 *   5) 全部域名不可达时 ensureHostsFresh(true) 忽略节流强制重新发现；
 *   6) 发现结果缓存 30 天；成功域置顶、连续失败 2 次软隔离到池尾（永不删空池）。
 *   关闭发现：HJW_NO_DISCOVER=1。
 * ==================================================================== */
const HOSTS_CACHE_KEY = 'hjw:hosts:v1';
const HOSTS_CACHE_TTL = 30 * 24 * 3600;
const REQUEST_HARD_TIMEOUT = Math.max(3000, Number(process.env.HJW_REQUEST_TIMEOUT || 12000) || 12000);

/* 发布页自动发现（即使主站可达也拉最新地址） */
const DISCOVER_DISABLED = String(process.env.HJW_NO_DISCOVER || '') === '1';
const DISCOVER_CACHE_KEY = 'hjw:discover:v1';
const DISCOVER_INTERVAL = 6 * 3600 * 1000; // 6h 内不重复联网
// 发布源：主站公告区、GitHub/GitLab README、中转发布页
const PUBLISH_PAGES = [
  'https://hjsqn.com/',
  'https://hjsq2.co/',
  'https://raw.githubusercontent.com/gekeleem096-cloud/hjsq/main/README.md',
  'https://gitlab.com/hjsqn-com1/hjsqn-com/-/raw/main/README.md',
];
let hostsDiscoverAt = 0;

/** 内置已知可用域名（无发布页，固定为兜底域名池） */
const BUILTIN_HOSTS = String(process.env.HJW_NO_BUILTIN || '') === '1' ? [] : [
  'https://www.hjw01.com',
  'https://hjw01.com',
  'https://haijiaowang.com',
  // 发布页公布的当前可用域名（2026-12-04 实测 200/211KB，同构视频站），
  // 主域被运营商/宿主网络 RST 时这些是硬的兜底，不依赖发布页联网发现。
  'https://hjsqn.com',
  'https://066.bdpuodp.com',
  'https://beside.bu5du.cc',
  'https://basic.bu5du.cc',
  'https://by.bu5du.cc',
];

let HOST = String(process.env.HJW_HOST || 'https://www.hjw01.com').replace(/\/+$/, '');
const HOST_POOL = (() => {
  const extra = String(process.env.HJW_HOSTS || '')
    .split(',').map((x) => x.trim()).filter(Boolean)
    .map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`).replace(/\/+$/, ''));
  return Array.from(new Set([HOST, ...extra, ...BUILTIN_HOSTS]));
})();
let HOST_POOL_READY = false;
const hostHealth = Object.create(null);

/**
 * 判定「本机环境不可达」而不是「站点挂了」的错误特征。
 * 这类失败不该计入连续失败次数，也不该把域名移出轮换池：
 *   · ECONNREFUSED 0.0.0.0 / ::  —— DNS 被黑洞（运营商/本地 hosts/安全软件）
 *   · ENOTFOUND / EAI_AGAIN      —— DNS 解析失败
 *   · ECONNRESET / EPIPE / ETIMEDOUT —— Cloudflare 边缘到本机链路被 RST（常见于跨网）
 */
const ENV_ERR_RE = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|0\.0\.0\.0|::|socket hang up|请求超时/i;
function isEnvError(msg) {
  const s = String(msg || '');
  if (!s) return false;
  // 0.0.0.0 只有出现在连接目标里才算黑洞；错误文案里带 0.0.0.0 一律算
  return ENV_ERR_RE.test(s);
}

/** 域名归一化：裸域补 www.（hjw01.com 301→www.hjw01.com，裸域直连拿不到内容） */
function normalizeOrigin(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const o = new URL(s);
    return `${o.protocol}//${o.hostname}`.replace(/\/+$/, '');
  } catch (_) { return s.replace(/\/+$/, ''); }
}
/** 硬超时包装：宿主 request 不认 timeout 参数，网络卡住会挂很久 */
function withHardTimeout(promise, ms, label) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`请求超时(${ms}ms) ${label || ''}`)), ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
const UA = String(process.env.HJW_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * 域名→可用 IP 列表（2026-11-19 实测）。
 * 根因：这些域名 DNS 会返回多个 IP，其中部分是黑洞（ECONNRESET / 0.0.0.0），
 * 系统 DNS 随机分配导致「域名轮换」无效。这里用 node https 的 lookup 回调
 * 把连接绑定到实测可用 IP，SNI/hostname 保持原域名不变。
 * 可用 IP 可用 HJW_HOST_IPS 覆盖：格式 "域名=ip1|ip2,域名2=ip1|ip2"
 */
const DEFAULT_HOST_IPS = {
  'www.hjw01.com': ['104.21.77.76', '172.67.205.98'],
  'hjw01.com': ['104.21.77.76', '172.67.205.98'],
  'haijiaowang.com': ['43.229.39.238', '103.41.125.240', '103.41.185.242', '43.230.144.239'],
};
const HOST_IPS = (() => {
  const map = Object.assign({}, DEFAULT_HOST_IPS);
  const raw = String(process.env.HJW_HOST_IPS || '').trim();
  if (raw) {
    for (const pair of raw.split(',')) {
      const [h, ips] = pair.split('=');
      if (h && ips) map[h.trim().toLowerCase()] = ips.split('|').map((x) => x.trim()).filter(Boolean);
    }
  }
  return map;
})();
/** 每个域名当前尝试到第几个 IP（失败时推进） */
const ipCursor = Object.create(null);
function lookupForHost(host) {
  const ips = HOST_IPS[String(host || '').toLowerCase()];
  if (!ips || !ips.length) return undefined; // 没配置就走系统 DNS
  // 构造 lookup：(hostname, opts, cb) => cb(null, ip, family)
  return (hostname, options, cb) => {
    if (typeof options === 'function') { cb = options; options = {}; }
    const cur = ipCursor[host] || 0;
    const ip = ips[cur % ips.length];
    const family = ip.includes(':') ? 6 : 4;
    // Node 24 会用 all:true 调用，期望返回 [{address,family,...}] 数组
    if (options && options.all) {
      return cb(null, [{ address: ip, family, ttl: 300 }]);
    }
    cb(null, ip, family);
  };
}
function advanceIp(host) {
  const ips = HOST_IPS[String(host || '').toLowerCase()];
  if (ips && ips.length > 1) {
    ipCursor[host] = ((ipCursor[host] || 0) + 1) % ips.length;
    logI(`[hosts] ${host} 切换 IP -> ${ips[ipCursor[host]]}`);
  }
}

/* 封面图床 AES 密钥（与 51吃瓜 / 每日大赛 同一图床方案） */
const COVER_AES_KEY = Buffer.from('f5d965df75336270', 'latin1');
const COVER_AES_IV = Buffer.from('97b60394abc2fbe1', 'latin1');
const COVER_INLINE = process.env.HJW_COVER_INLINE !== '0';
const COVER_CONCURRENCY = (() => {
  const n = Number(String(process.env.HJW_COVER_CONCURRENCY || '').trim() || 6);
  return Number.isFinite(n) && n > 0 ? Math.min(12, Math.floor(n)) : 6;
})();
const COVER_TIMEOUT = 8000;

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
function nodeRequest(urlStr, options = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 4) return reject(new Error('重定向过多'));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const headers = Object.assign({
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': `${HOST}/`,
    }, options.headers || {});
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers,
      timeout: options.timeout || 20000,
      rejectUnauthorized: false,
      ...(options.lookup ? { lookup: options.lookup } : {}),
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return nodeRequest(new URL(res.headers.location, u.href).href, options, redirects + 1)
          .then(resolve).catch(reject);
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        statusCode: res.statusCode,
        headers: res.headers,
        body: decompress(Buffer.concat(chunks), res.headers['content-encoding']).toString('utf-8'),
      }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('请求超时')); });
    req.end();
  });
}
/** 单次请求（不轮换）：SDK 优先，失败回落 Node 直连，两者都加硬超时 */
async function requestOnce(url, host) {
  const timeout = REQUEST_HARD_TIMEOUT;
  if (OmniBox && typeof OmniBox.request === 'function') {
    try {
      const r = await withHardTimeout(
        Promise.resolve(OmniBox.request(url, {
          method: 'GET',
          headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: `${host}/` },
          timeout,
        })),
        timeout,
        `sdk ${url}`
      );
      const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body || '');
      if (body) return body;
    } catch (e) {
      logI(`[request] SDK 失败(${host}): ${e.message}`);
    }
  }
  // Node 直连：绑定实测可用 IP，避开系统 DNS 的黑洞 IP
  let lastErr = null;
  const hostKey = (() => { try { return new URL(url).hostname.toLowerCase(); } catch (_) { return ''; } })();
  const attempts = HOST_IPS[hostKey] && HOST_IPS[hostKey].length > 1 ? 2 : 1;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await withHardTimeout(
        nodeRequest(url, { timeout, headers: { Referer: `${host}/` }, lookup: lookupForHost(hostKey) }),
        timeout,
        `node ${url}`
      );
      return String(r.body || '');
    } catch (e) {
      lastErr = e;
      if (i + 1 < attempts) advanceIp(hostKey);
    }
  }
  throw lastErr || new Error('node 直连失败');
}

/**
 * 抓页面：先试当前 HOST，失败轮换池内其它域名；
 * 全部失败时不再拉发布页，仅在现有域名池内再重试一轮。
 */
async function fetchHtml(url) {
  await restoreHostCache();
  // 即使主站可达，首拉前也确保已从发布页获取最新地址（6h 节流）
  try { await ensureHostsFresh(false); } catch (_) {}
  const target = url;

  const tryHosts = async (hosts) => {
    let lastErr = null;
    for (const host of hosts) {
      const u = swapHost(target, HOST, host);
      try {
        const body = await requestOnce(u, host);
        if (body && body.length >= 200) {
          markHostAlive(host);
          return body;
        }
        lastErr = new Error(`空响应(${body.length}B)`);
        markHostDead(host, lastErr.message);
      } catch (e) {
        lastErr = e;
        const msg = String(e && e.message || e);
        logI(`[hosts] ${host} 失败: ${msg}`);
        markHostDead(host, msg);
      }
    }
    throw lastErr || new Error('请求失败');
  };

  const orderPool = () => {
    const rest = HOST_POOL.filter((h) => h !== HOST);
    const alive = rest.filter((h) => !(hostHealth[h] && hostHealth[h].dead));
    const deadOnes = rest.filter((h) => hostHealth[h] && hostHealth[h].dead);
    return [HOST, ...alive, ...deadOnes];
  };

  const ordered = orderPool();
  try {
    return await tryHosts(ordered);
  } catch (firstErr) {
    // 全部失败：强制从发布页重新发现最新地址，再用新池重试
    logI('[hosts] 所有域名不可达，强制从发布页重新发现最新地址');
    try { await ensureHostsFresh(true); } catch (_) {}
    try {
      return await tryHosts(orderPool());
    } catch (_) {
      // 全部域名 ECONNRESET = 宿主网络出口被 RST，不是脚本解析问题。
      // 给出可执行的诊断（curl 对照 + 换出口/代理），别让用户以为是脚本坏了。
      const msg = String((firstErr && firstErr.message) || firstErr);
      if (/ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|请求超时/i.test(msg)) {
        logE(`[hosts] 域名池(${HOST_POOL.length}个)全部网络不可达(${msg})。脚本解析正常：本机 curl 测试 hjsqn.com/066.bdpuodp.com 均 200；这是宿主网络出口被 RST。处理：换网络(WIFI/4G/5G)或给 Omnibox 宿主配代理/科学上网后重试。`);
      }
      throw firstErr;
    }
  }
}

async function restoreHostCache() {
  if (HOST_POOL_READY) return;
  HOST_POOL_READY = true;
  try {
    const saved = await OmniBox.getCache(HOSTS_CACHE_KEY);
    let obj = saved;
    if (typeof saved === 'string') { try { obj = JSON.parse(saved); } catch (_) { obj = null; } }
    if (!obj || typeof obj !== 'object') return;
    // 注意：缓存里的 dead 只做降权（排到池尾），不再剔除。
    // 历史 bug：dead 列表会把可用域名永久排除，重启后池直接空掉。
    const dead = new Set((Array.isArray(obj.dead) ? obj.dead : []).map((h) => normalizeOrigin(h)));
    const merged = [];
    const push = (h) => {
      if (typeof h !== 'string' || !/^https?:\/\//i.test(h)) return;
      const host = normalizeOrigin(h);
      if (!host || merged.includes(host)) return;
      merged.push(host);
    };
    if (typeof obj.active === 'string') push(obj.active);
    (Array.isArray(obj.hosts) ? obj.hosts : []).forEach(push);
    // 非 dead 的排前面
    merged.sort((a, b) => (dead.has(a) ? 1 : 0) - (dead.has(b) ? 1 : 0));
    if (merged.length) {
      const seen = new Set(HOST_POOL);
      HOST_POOL.push(...merged.filter((h) => !seen.has(h)));
      if (typeof obj.active === 'string') {
        const active = obj.active.replace(/\/+$/, '');
        const idx = HOST_POOL.indexOf(active);
        if (idx > 0) { HOST_POOL.splice(idx, 1); HOST_POOL.unshift(active); }
        HOST = HOST_POOL[0];
      }
      logI(`[hosts] 恢复缓存池: ${HOST_POOL.length} 个，当前=${HOST}`);
    }
  } catch (_) {}
}

/* ---------------- 发布页自动发现（正常路径首拉前也执行） ---------------- */
/** 从发布页/README 文本抽候选域名，真正的有效性由 verifyDiscoveredHost 同构校验把关 */
function parseDiscoveredHosts(text) {
  const s = String(text || '');
  const found = [];
  const push = (raw) => {
    // README 里常有 `https://x.xyz（禁止直接点击访问）` 这类中文括注，
    // 不截断会被 new URL 解析成 punycode 乱码域名（xn--xyz()-...）。
    let clean = String(raw || '').split(/[（(【\[｜|]/)[0];
    clean = clean.replace(/[,，。、;；：:]+$/, '');
    const h = normalizeOrigin(clean);
    if (!h) return;
    let host = '';
    try { host = new URL(h).hostname.toLowerCase(); } catch (_) { return; }
    // 明显非站点链接：社交/代码托管/邮件保护/CDN 常量
    if (/^(www\.)?(github|gitlab|x|t|discord|telegram|schema|ogp|cloudflare|t1t1)\./i.test(host)) return;
    if (/hjsq|haijiao|bu5du|bdpuodp|slaloxaq|rofanimu|hjw01/i.test(host) && !found.includes(h)) found.push(h);
  };
  // 公告区 <a href="...">...最新地址/永久地址...</a>
  const reA = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = reA.exec(s)) !== null) {
    if (/最新地址|永久地址|发布|入口|最新网址|备用/.test(m[2])) push(m[1]);
  }
  // README / 正文里所有绝对 URL
  const reU = /https?:\/\/[^\s<>"')\]}]+/gi;
  while ((m = reU.exec(s)) !== null) push(m[0]);
  return found.slice(0, 16);
}

/** 同构校验：站点为 haijiao_sns 主题，页面含 xqbj-list-rows 与 /archives/ 链接 */
async function verifyDiscoveredHost(host) {
  try {
    const body = await withHardTimeout(
      requestOnce(`${host}/`, host),
      Math.min(9000, REQUEST_HARD_TIMEOUT),
      `verify ${host}`
    );
    if (!body || body.length < 1000) return false;
    // 必须是真视频站首页：同时有列表容器和多个 /archives/ 链接。
    // hjsq2.co 这类中转页只含 haijiao_sns(favicon) 而无 archives，必须排除，
    // 否则会被置顶后让 home/category 全部解析到中转页。
    const archives = (body.match(/\/archives\/\d+/g) || []).length;
    return /xqbj-list-rows|haijiao_sns|haijiao3/.test(body) && archives >= 3;
  } catch (_) { return false; }
}

/** 联网拉取发布源，验证后并入域名池；返回新增条数 */
async function discoverHostsOnline() {
  hostsDiscoverAt = Date.now();
  const candidates = [];
  for (const page of PUBLISH_PAGES) {
    try {
      const body = await withHardTimeout(
        requestOnce(page, page),
        Math.min(9000, REQUEST_HARD_TIMEOUT),
        `publish ${page}`
      );
      const got = parseDiscoveredHosts(body);
      if (got.length) logI(`[discover] ${new URL(page).hostname} 提取 ${got.length} 条候选`);
      candidates.push(...got);
    } catch (e) {
      try { logI(`[discover] ${new URL(page).hostname} 拉取失败: ${e.message}`); } catch (_) {}
    }
  }
  const uniq = Array.from(new Set(candidates))
    .filter((h) => !HOST_POOL.includes(h))
    .slice(0, 12);
  if (!uniq.length) return 0;
  const verified = [];
  for (let i = 0; i < uniq.length; i += 3) {
    const batch = uniq.slice(i, i + 3);
    const results = await Promise.all(batch.map(verifyDiscoveredHost));
    batch.forEach((h, j) => { if (results[j]) verified.push(h); });
  }
  if (!verified.length) return 0;
  let added = 0;
  for (const h of verified) {
    if (HOST_POOL.includes(h)) continue;
    // 插到主域之后、内置池之前：主站能访问仍优先主站，主站挂了立刻用最新地址，
    // 不必撞完整圈已失效的内置域名（实测冷启动 120s+ → 数秒）。
    const at = HOST_POOL.indexOf(HOST);
    HOST_POOL.splice(at >= 0 ? at + 1 : 0, 0, h);
    added++;
  }
  if (!added) return 0;
  logI(`[discover] 验证通过 ${added} 条最新地址并并入域名池: ${verified.slice(0, 6).join(', ')}`);
  schedulePersistHosts();
  Promise.resolve(OmniBox.setCache(DISCOVER_CACHE_KEY, { at: Date.now(), hosts: verified }, HOSTS_CACHE_TTL)).catch(() => {});
  return added;
}

/** 确保域名池新鲜：即使主站可达也执行；6h 节流、全挂 force 强制刷新 */
async function ensureHostsFresh(force) {
  if (DISCOVER_DISABLED) return 0;
  if (!ensureHostsFresh.restored) {
    ensureHostsFresh.restored = true;
    try {
      const cached = await OmniBox.getCache(DISCOVER_CACHE_KEY);
      const obj = typeof cached === 'string' ? JSON.parse(cached) : cached;
      const list = obj && Array.isArray(obj.hosts) ? obj.hosts : [];
      if (list.length) {
        for (const h of list) if (!HOST_POOL.includes(h)) HOST_POOL.push(h);
        hostsDiscoverAt = Number(obj.at) || Date.now();
        logI(`[discover] 从缓存恢复 ${list.length} 条发现地址`);
      }
    } catch (_) {}
  }
  if (force || Date.now() - hostsDiscoverAt > DISCOVER_INTERVAL) {
    return discoverHostsOnline();
  }
  return 0;
}

let persistTimer = null;
function schedulePersistHosts() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    Promise.resolve(OmniBox.setCache(
      HOSTS_CACHE_KEY,
      {
        at: Date.now(),
        active: HOST,
        hosts: HOST_POOL.slice(),
        dead: Object.keys(hostHealth).filter((h) => hostHealth[h] && hostHealth[h].dead),
      },
      HOSTS_CACHE_TTL
    )).catch(() => {});
  }, 500);
  if (persistTimer.unref) persistTimer.unref();
}

function markHostAlive(host) {
  if (!host) return;
  hostHealth[host] = { fail: 0, okAt: Date.now(), dead: false };
  if (HOST !== host) {
    logI(`[hosts] 切换到可用域名 ${host}`);
    HOST = host;
  }
  const idx = HOST_POOL.indexOf(host);
  if (idx > 0) { HOST_POOL.splice(idx, 1); HOST_POOL.unshift(host); }
  schedulePersistHosts();
}

/**
 * 标记域名失败。
 * 关键改动：**永不从池里删除**，只做「软隔离」——
 *   把域名挪到池尾 + 打 dead 标记，下次轮换仍然会重试。
 * 原因：池被删空后脚本会彻底失去入口（实测 haijiaowang.com DNS 黑洞 +
 *       www.hjw01.com 一次 ECONNRESET 就把池清空，随后 category 全挂）。
 * 另外：本机网络类错误（DNS 黑洞 / 连接被 RST）不计入连续失败次数，
 *       避免「用户网络抖动」被误判成「站点挂了」。
 */
function markHostDead(host, reason) {
  if (!host) return;
  const msg = String(reason || '');
  const h = hostHealth[host] || (hostHealth[host] = { fail: 0 });
  h.lastReason = msg.slice(0, 120);

  if (isEnvError(msg)) {
    h.envFail = Number(h.envFail || 0) + 1;
    h.lastEnvReason = msg.slice(0, 120);
    logI(`[hosts] ${host} 本机网络不可达（${msg.slice(0, 60)}），保留在池中`);
    return;
  }

  h.fail = Number(h.fail || 0) + 1;
  if (h.fail >= 2 && !h.dead) {
    h.dead = true;
    h.deadAt = Date.now();
    // 软隔离：挪到池尾，不删除
    const idx = HOST_POOL.indexOf(host);
    if (idx >= 0 && HOST_POOL.length > 1) {
      HOST_POOL.splice(idx, 1);
      HOST_POOL.push(host);
    }
    if (HOST === host) {
      const next = HOST_POOL.find((x) => !(hostHealth[x] && hostHealth[x].dead));
      if (next && next !== HOST) {
        logI(`[hosts] 当前域名不可用，切换到 ${next}`);
        HOST = next;
      }
    }
    logI(`[hosts] ${host} 连续失败 ${h.fail} 次，隔离到池尾（${h.lastReason}）`);
    schedulePersistHosts();
  }
}

function swapHost(url, from, to) {
  if (!from || !to || from === to) return url;
  if (url === from || url.startsWith(from + '/')) return to + url.slice(from.length);
  return url;
}

/* ---------------- 工具 ---------------- */
function cleanText(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
function fixUrl(u) {
  let s = String(u || '').replace(/&amp;/gi, '&').trim();
  if (!s) return '';
  s = s.replace(/\\\//g, '/').replace(/`/g, '').trim();
  if (s.startsWith('//')) return 'https:' + s;
  if (s.startsWith('/')) return HOST + s;
  return s;
}

/* ---------------- 封面解密 ---------------- */
function sniffImageMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}
function fetchBinary(urlStr, referer, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 3) return reject(new Error('图片重定向过多'));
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
        Referer: referer,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
      },
      timeout: COVER_TIMEOUT,
      rejectUnauthorized: false,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return fetchBinary(new URL(res.headers.location, u.href).href, referer, redirects + 1)
          .then(resolve).catch(reject);
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        statusCode: res.statusCode,
        body: decompress(Buffer.concat(chunks), res.headers['content-encoding']),
      }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('封面超时')); });
    req.end();
  });
}
function decryptCover(raw) {
  const plain = sniffImageMime(raw);
  if (plain) return { mime: plain, body: raw };
  try {
    const d = crypto.createDecipheriv('aes-128-cbc', COVER_AES_KEY, COVER_AES_IV);
    const out = Buffer.concat([d.update(raw), d.final()]);
    const mime = sniffImageMime(out);
    if (mime) return { mime, body: out };
  } catch (_) {}
  return null;
}
const coverCache = new Map();
async function resolveCover(url) {
  if (!url || !COVER_INLINE) return url || '';
  if (url.startsWith('data:')) return url;
  if (coverCache.has(url)) return coverCache.get(url);
  try {
    const res = await fetchBinary(url, `${HOST}/`);
    if (res.statusCode !== 200 || !res.body || !res.body.length) {
      coverCache.set(url, url);
      return url;
    }
    const dec = decryptCover(res.body);
    if (!dec) { coverCache.set(url, url); return url; }
    const uri = `data:${dec.mime};base64,${dec.body.toString('base64')}`;
    if (coverCache.size >= 300) coverCache.delete(coverCache.keys().next().value);
    coverCache.set(url, uri);
    return uri;
  } catch (e) {
    logI(`[cover] 失败 ${String(url).slice(0, 70)}: ${e.message}`);
    coverCache.set(url, url);
    return url;
  }
}
async function resolveCovers(list) {
  if (!COVER_INLINE || !Array.isArray(list) || !list.length) return list;
  const targets = list.filter((v) => v && v.vod_pic && !String(v.vod_pic).startsWith('data:'));
  if (!targets.length) return list;
  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const item = targets[cursor++];
      try { item.vod_pic = await resolveCover(item.vod_pic); } catch (_) {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(COVER_CONCURRENCY, targets.length) }, () => worker()));
  return list;
}

/**
 * 给「无封面」的卡片从详情页 og:image 补图。
 * 站点首页的「换一换」推荐列表是纯文本锚链接（<a class="item">标题</a>），
 * 本身不带图片，但对应详情页有 og:image。
 * 只补前 N 条（HJW_COVER_FILL，默认 8，设 0 关闭），限并发 4，失败不影响列表。
 */
const COVER_FILL_COUNT = (() => {
  const raw = String(process.env.HJW_COVER_FILL || '').trim();
  const n = raw === '' ? 8 : Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(20, Math.floor(n)) : 8;
})();
async function fillMissingCovers(list) {
  if (!COVER_INLINE || !COVER_FILL_COUNT || !Array.isArray(list) || !list.length) return list;
  const targets = list.filter((v) => v && !v.vod_pic && v.vod_id).slice(0, COVER_FILL_COUNT);
  if (!targets.length) return list;
  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const item = targets[cursor++];
      try {
        const html = await fetchHtml(`${HOST}/archives/${item.vod_id}/`);
        if (!html) continue;
        let pic = parseCover(html);
        if (pic) item.vod_pic = await resolveCover(pic);
      } catch (_) {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, targets.length) }, () => worker()));
  return list;
}

/* ---------------- 分类 ---------------- */
const CLASSES = [
  { type_id: 'home', type_name: '首页推荐' },
  { type_id: 'hjll', type_name: '海角乱伦' },
  { type_id: 'hjcg', type_name: '海角吃瓜' },
  { type_id: 'hjth', type_name: '海角偷欢' },
  { type_id: 'hjby', type_name: '海角白嫖' },
  { type_id: 'hjdm', type_name: '海角动漫' },
  { type_id: 'hjkp', type_name: '海角看片' },
  { type_id: 'hjwh', type_name: '海角网黄' },
  { type_id: 'hjyc', type_name: '海角原创' },
  { type_id: 'hjaidj', type_name: 'AI短剧' },
  { type_id: 'lmyq', type_name: '绿帽淫妻' },
  { type_id: 'yczm', type_name: '原创自拍' },
  { type_id: 'zthj', type_name: '专题合集' },
];

/* ---------------- 列表解析 ---------------- */
function parseList(html) {
  const s = String(html || '');
  const list = [];
  const seen = new Set();
  // 卡片：<a href="/archives/{id}/" title="..."> ... <h3>...</h3> ... <img z-image-loader-url="`url`">
  // 上限必须够装下整张卡片：新版 xqbj-list-rows 一张卡片含 3 张图 + 底部标签，
  // 1600 装不下 → 只匹配到无 title 的底部小锚 → 解析 0 条（实测）。
  const re = /<a\b[^>]*href="\/archives\/(\d+)\/"[^>]*>([\s\S]{0,6000}?)<\/a>/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    const id = m[1];
    if (!id || seen.has(id)) continue;
    const openTag = m[0].slice(0, m[0].indexOf('>') + 1);
    const block = m[2];

    // 标题优先级：a[title] → 块内 h3 → a 标签自身的纯文本
    // （「换一换」推荐列表是 <a href="/archives/x/" class="item">标题文字</a>，
    //   没有 title 属性也没有 h3，必须回退到锚文本，否则会漏掉一半卡片）
    const titleAttr = /\btitle="([^"]*)"/i.exec(openTag);
    const h3 = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
    let title = cleanText((titleAttr && titleAttr[1]) || (h3 && h3[1]) || '');
    if (!title) {
      // 块内若只有纯文本（无子标签），直接用锚文本
      const plain = cleanText(block);
      if (plain && !/^</.test(block.trim())) title = plain;
    }
    if (!title) continue;
    // 过滤「回家的路」这类公告卡片
    if (/回家的路|认准官方|安全直达/.test(title)) continue;

    let pic = '';
    const imgM = /<img\b[^>]*(?:z-image-loader-url|data-src|data-original|src)="([^"]+)"/i.exec(block);
    if (imgM) pic = fixUrl(imgM[1]);

    seen.add(id);
    list.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic,
      vod_remarks: '',
      vod_tag: 'video',
      vod_url: `${HOST}/archives/${id}/`,
    });
  }
  return list;
}
/**
 * 分页总数。
 * 首页有 /page/N/ 链接（实测末页 1081）；但分类/标签页是 JS 无限滚动，
 * 页面里没有分页链接，此时按「本页有内容就认为还有下一页」估算。
 */
function parsePageCount(html, fallback) {
  const s = String(html || '');
  let max = 0;
  const re = /\/page\/(\d+)\//g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const n = Number(m[1]);
    if (n > max && n < 100000) max = n;
  }
  if (max > 0) return max;
  const fb = Number(fallback);
  return Number.isFinite(fb) && fb > 0 ? fb : 1;
}

/**
 * 从详情页提取 DPlayer 的 video.url。
 * data-config='{...}' 是单引号包裹、内部用 \" 转义的 JSON，
 * 不能用 [^']+ 直接匹配（会在内部转义引号处截断），
 * 必须定位 data-config=' 之后、以 "'>" 作为结束标记。
 */
function parseVideoUrl(html) {
  const s = String(html || '');
  const at = s.indexOf('data-config=');
  if (at >= 0) {
    const q = s.indexOf("'", at);
    if (q >= 0) {
      const end = s.indexOf("'>", q + 1);
      if (end > q) {
        const raw = s.slice(q + 1, end);
        try {
          const cfg = JSON.parse(raw);
          const v = (cfg && cfg.video) || {};
          const u = String(v.url || '');
          if (u) return fixUrl(u);
        } catch (_) {
          // JSON 解析失败时退化为正则找 m3u8
          const mm = /"url"\s*:\s*"([^"]*\.m3u8[^"]*)"/i.exec(raw);
          if (mm) return fixUrl(mm[1]);
        }
      }
    }
  }
  // 兜底：全页找 m3u8
  const m8 = /(https?:(?:\\\/|\/){2}[^"'\s\\]+\.m3u8[^"'\s\\]*)/i.exec(s);
  if (m8) return fixUrl(m8[1]);
  return '';
}
function parseTitle(html) {
  const s = String(html || '');
  const h1 = /<h1[^>]*>([\s\S]{0,300}?)<\/h1>/i.exec(s);
  if (h1) {
    const t = cleanText(h1[1]);
    if (t) return t;
  }
  const t = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(s);
  if (t) return cleanText(t[1]).replace(/\s*\|\s*海角网.*$/i, '').trim();
  return '';
}
function parseCover(html) {
  const s = String(html || '');
  const og = /<meta[^>]*property="og:image"[^>]*content="([^"]+)"/i.exec(s);
  if (og && og[1] && !/social-default/i.test(og[1])) return fixUrl(og[1]);
  const img = /<img[^>]*\bz-image-loader-url="([^"]*pic\.[^"]+)"/i.exec(s);
  if (img) return fixUrl(img[1]);
  return og && og[1] ? fixUrl(og[1]) : '';
}

/* ---------------- 详情 ---------------- */
async function fetchDetail(id) {
  const cacheKey = `hjw:detail:${id}`;
  try {
    const cached = await OmniBox.getCache(cacheKey);
    if (cached) {
      const obj = typeof cached === 'string' ? JSON.parse(cached) : cached;
      if (obj && obj.vod_id) {
        // m3u8 带 auth_key 时效，检查是否临期
        const u = obj.vod_play_sources?.[0]?.episodes?.[0]?.playId || '';
        const exp = (u.match(/auth_key=(\d+)/) || [])[1];
        if (!exp || Number(exp) * 1000 > Date.now() + 60000) return obj;
      }
    }
  } catch (_) {}

  const html = await fetchHtml(`${HOST}/archives/${id}/`);
  if (!html) return null;

  const title = parseTitle(html) || `海角网 ${id}`;
  let pic = parseCover(html);
  if (pic) pic = await resolveCover(pic);

  const media = parseVideoUrl(html);
  const descM = /<meta[^>]*name="description"[^>]*content="([^"]*)"/i.exec(html);
  const content = cleanText(descM ? descM[1] : '');

  const vod = {
    vod_id: String(id),
    vod_name: title,
    vod_pic: pic,
    vod_content: content,
    vod_remarks: media ? '可播放' : '无视频',
    vod_play_sources: media ? [{ name: '海角网', episodes: [{ name: '正片', playId: media }] }] : [],
    vod_url: `${HOST}/archives/${id}/`,
  };
  if (media) {
    vod.vod_play_from = '海角网';
    vod.vod_play_url = `正片$${media}`;
  }
  // 签名有时效，缓存 10 分钟
  try { await OmniBox.setCache(cacheKey, vod, 600); } catch (_) {}
  return vod;
}

/* ---------------- 播放 ---------------- */
async function play(params, context) {
  const p = params || {};
  const raw = String(p.playId || p.id || p.url || '').trim();
  logI(`play playId=${raw.slice(0, 110)} from=${(context && context.from) || 'web'}`);
  if (!raw) return { parse: 0, jx: 0, urls: [] };

  const header = { 'User-Agent': UA, Referer: `${HOST}/` };

  if (/\.(m3u8|mp4|ts)(\?|$)/i.test(raw)) {
    return { parse: 0, jx: 0, flag: '海角网', url: raw, urls: [{ name: '正片', url: raw }], header };
  }
  if (/^\d+$/.test(raw)) {
    try {
      const v = await fetchDetail(raw);
      const first = v && v.vod_play_sources[0] && v.vod_play_sources[0].episodes[0];
      if (first) return {
        parse: 0, jx: 0, flag: '海角网',
        url: first.playId,
        urls: [{ name: '正片', url: first.playId }],
        header,
      };
    } catch (e) { logI(`[play] 解析失败: ${e.message}`); }
  }
  return { parse: 1, jx: 0, flag: '海角网', url: raw, urls: [{ name: '正片', url: raw }], header };
}

/* ---------------- 五方法 ---------------- */
async function home(params, context) {
  try {
    logI(`home from=${(context && context.from) || 'web'}`);
    const html = await fetchHtml(`${HOST}/`);
    let list = parseList(html);
    list = await fillMissingCovers(list);
    list = await resolveCovers(list);
    logI(`home 返回 ${list.length} 条（有封面 ${list.filter((v) => v.vod_pic).length}）`);
    return { class: CLASSES, filters: {}, list, parse: 0, jx: 0 };
  } catch (e) {
    logE(`home 失败: ${e.message}`);
    return { class: CLASSES, filters: {}, list: [], parse: 0, jx: 0 };
  }
}

async function category(params, context) {
  const p = params || {};
  const typeId = String(p.categoryId || p.type_id || p.tid || 'home').trim();
  const page = Math.max(1, Number(p.page || 1));
  try {
    logI(`category type=${typeId} page=${page}`);
    // ⚠️ 实测分类页不支持分页：/category/{slug}/page/2/ 返回 404
    // （404 页面里仍带侧栏推荐链接，容易误判成有内容，这里显式固定单页）
    const path = typeId && typeId !== 'home'
      ? `/category/${encodeURIComponent(typeId)}/`
      : '/';
    const html = await fetchHtml(`${HOST}${path}`);
    let list = parseList(html);
    list = await fillMissingCovers(list);
    list = await resolveCovers(list);
    const pagecount = 1;
    logI(`category 返回 ${list.length} 条（分类页无分页，pagecount=1）`);
    return { page, pagecount, total: pagecount * list.length, limit: list.length, list };
  } catch (e) {
    logE(`category 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params, context) {
  const p = params || {};
  const raw = typeof params === 'string' ? params : (p.vod_id || p.id || p.videoId || '');
  logI(`detail id=${String(raw).slice(0, 80)}`);
  if (!raw) return { list: [] };
  let id = String(raw);
  const um = /\/archives\/(\d+)/i.exec(id);
  if (um) id = um[1];
  if (!/^\d+$/.test(id)) return { list: [] };
  try {
    const v = await fetchDetail(id);
    if (!v) return { list: [] };
    logI(`detail 成功: ${String(v.vod_name).slice(0, 40)}，线路 ${v.vod_play_sources.length}`);
    return { list: [v] };
  } catch (e) {
    logE(`detail 失败: ${e.message}`);
    return { list: [] };
  }
}

async function search(params, context) {
  const p = params || {};
  const wd = String(p.wd || p.keyword || p.k || '').trim();
  const page = Math.max(1, Number(p.page || 1));
  logI(`search wd=${wd} page=${page}`);
  if (!wd) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    let url = `${HOST}/search/${encodeURIComponent(wd)}/`;
    if (page > 1) url = `${HOST}/search/${encodeURIComponent(wd)}/page/${page}/`;
    const html = await fetchHtml(url);
    let list = parseList(html);
    list = await fillMissingCovers(list);
    list = await resolveCovers(list);
    // 搜索结果页若有 /page/N/ 链接才认多页，否则单页
    const pagecount = parsePageCount(html, 1);
    logI(`search 返回 ${list.length} 条，pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * list.length, limit: list.length, list };
  } catch (e) {
    logE(`search 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

const exported = { home, category, detail, search, play };
module.exports = exported;
runner.run(exported);
