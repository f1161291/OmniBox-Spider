// @name 91热爆
// @author 宝宝巴士
// @description 91rb.com（91热爆）采集源 + 91rb.me 容灾：两域共用 api.yunpp.org/h5/v1 API（API 仅接受 Origin=https://91rb.me）；首页/分类(全部导航分类+排序)/搜索/详情/播放(m3u8直链)五方法；封面明文 JPEG；API 偶发空体自动重试
// @version 1.1.1
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/91rb.js
// @dependencies axios

/**
 * ============ 91rb.com（91热爆）+ 91rb.me 容灾 ============
 *
 * 【站点事实（实测）】
 *   主域 91rb.com（SSR/前端），备用域 91rb.me（SPA）。
 *   两域共享同一后端：91rb.me/config.json 明确 site_domain="91rb.com"，
 *   api_bases=["https://api.yunpp.org/h5/v1"]，image_base="https://imga.yunimg.org"。
 *   注意：API 校验 Origin/Referer，仅接受 https://91rb.me（91rb.com 会 403 bad_origin），
 *   且每个请求必须带 domain=91rb.com 参数、X-Device-Id 头。
 *   主域 91rb.com 子页在部分网络下 TLS 1.3/HTTP2 握手被 reset，故以 API 为主数据源，
 *   并对两域做 config.json 探测容灾（任一域可达即可获得 API 配置）。
 *
 *   API 端点：
 *     GET /config.json                    （前端域上）site_domain / api_bases / image_base
 *     GET /category/nav                   导航分类 items[{type,category_id,slug,label}]
 *     GET /home/reco?size=N               首页推荐 list[]
 *     GET /content?content_type=video&cat={slug}&page=N&size=20&sort=new|hot
 *     GET /search?wd={kw}&page=N&size=20  搜索
 *     GET /play?token={item.id}           详情（含 content.player.play 播放令牌）
 *     GET /play-url?ref={player.play}     播放地址（play_url: master.m3u8，CORS *）
 *
 *   视频条目字段：id / url / title / cover / cover_v / duration(秒) / categories / tags / views / published_at
 *   封面 imga.yunimg.org 是明文 JPEG，无需解密。
 *
 * 【环境变量】
 *   RB_HOSTS          前端域名列表（逗号分隔），默认 https://91rb.com,https://91rb.me
 *   RB_API_ORIGIN     API 允许的 Origin，默认 https://91rb.me
 *   RB_API_BASE       覆盖 API 基址，默认从 config.json 读取
 *   RB_DOMAIN         API domain 参数，默认 91rb.com
 *   RB_UA             自定义 User-Agent
 *   RB_TIMEOUT        请求超时毫秒，默认 15000
 *   RB_PAGE_SIZE      每页条数，默认 20
 *   RB_DEVICE_ID      指定固定 X-Device-Id（默认每次运行生成随机 UUID）
 *   RB_QUOTA_RETRY    游客配额(40301)时轮换 device-id 的最大重试次数，默认 2
 *   RB_AUTH           登录后的 Bearer Token（Authorization: Bearer），登录后不受游客配额限制
 *   RB_PROXY          上游 HTTP 代理，如 http://127.0.0.1:7890（用于更换出口 IP 重置游客配额）
 *   说明：/play-url 有「游客每日 3 部免费」配额，**实测配额按 IP 计算**（换 device-id 无效），
 *         返回 40301 时：有 RB_AUTH 用登录态、有 RB_PROXY 可换 IP；否则只能等次日或登录。
 */

const axios = require('axios');
let OmniBox;
try { OmniBox = require('omnibox_sdk'); }
catch (_) { OmniBox = { log(l, m) { try { console.error(`[${l}] ${m}`); } catch (_) {} } }; }
let runner;
try { runner = require('spider_runner'); }
catch (_) { runner = { run() {} }; }

const PREFIX = '[91rb]';
const HOSTS = String(process.env.RB_HOSTS || 'https://91rb.com,https://91rb.me')
  .split(',').map((x) => x.trim().replace(/\/+$/, '')).filter((x) => /^https?:\/\//i.test(x));
const API_ORIGIN = String(process.env.RB_API_ORIGIN || 'https://91rb.me').replace(/\/+$/, '');
const DOMAIN = String(process.env.RB_DOMAIN || '91rb.com').trim();
const UA = String(process.env.RB_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.RB_TIMEOUT || 15000) || 15000);
const PAGE_SIZE = Math.max(1, Math.min(60, Number(process.env.RB_PAGE_SIZE || 20) || 20));

// 游客身份：X-Device-Id 绑定每日 3 部免费配额；配额耗尽(40301)时轮换随机 UUID 重试。
// 与前端一致：newDevice() 生成 "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx" 格式。
function newDeviceId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : ((r & 3) | 8)).toString(16);
  });
}
let DEVICE_ID = String(process.env.RB_DEVICE_ID || '').trim() || newDeviceId();
const MAX_ATTEMPTS = 3;
const QUOTA_RETRY = Math.max(0, Math.min(10, Number(process.env.RB_QUOTA_RETRY || 2) || 0));
const AUTH_TOKEN = String(process.env.RB_AUTH || '').trim();
const PROXY_URL = String(process.env.RB_PROXY || '').trim();
function proxyConfig() {
  if (!PROXY_URL) return {};
  try {
    const u = new URL(PROXY_URL);
    return { proxy: { protocol: u.protocol.replace(':', ''), host: u.hostname, port: Number(u.port) || 8080 } };
  } catch (_) { return {}; }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) {
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
  try { process.stderr.write(`[${level}] ${PREFIX} ${msg}\n`); } catch (_) {}
}
function text(v, d = '') { return v == null ? d : String(v).trim() || d; }

function headers(host) {
  return {
    'User-Agent': UA,
    'Origin': API_ORIGIN,
    'Referer': `${API_ORIGIN}/`,
    'X-Device-Id': DEVICE_ID,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    ...(AUTH_TOKEN ? { 'Authorization': `Bearer ${AUTH_TOKEN}` } : {}),
  };
}

/* ---------------- 容灾：前端域探测 + API 基址 ---------------- */
let _configPromise = null;
async function getConfig() {
  if (_configPromise) return _configPromise;
  _configPromise = (async () => {
    const envBase = String(process.env.RB_API_BASE || '').trim().replace(/\/+$/, '');
    let apiBases = envBase ? [envBase] : ['https://api.yunpp.org/h5/v1'];
    let imageBase = 'https://imga.yunimg.org';
    let hostUsed = HOSTS[0] || 'https://91rb.com';
    let ok = false;
    for (const host of HOSTS) {
      try {
        const res = await axios.get(`${host}/config.json`, {
          timeout: Math.min(8000, TIMEOUT), validateStatus: () => true,
          headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        });
        if (res.status !== 200) continue;
        const cfg = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
        if (Array.isArray(cfg.api_bases) && cfg.api_bases.length) apiBases = cfg.api_bases.map((x) => String(x).replace(/\/+$/, ''));
        if (cfg.image_base) imageBase = String(cfg.image_base).replace(/\/+$/, '');
        hostUsed = host;
        ok = true;
        log('info', `容灾探测成功 ${host}/config.json apiBases=${apiBases.join(',')}`);
        break;
      } catch (e) { log('warn', `容灾探测 ${host}/config.json 失败: ${e.message}`); }
    }
    if (!ok) log('warn', `所有前端域探测失败，使用内置 API 基址 ${apiBases.join(',')}`);
    return { apiBases, imageBase, hostUsed };
  })().catch((e) => { _configPromise = null; throw e; });
  return _configPromise;
}

/** API GET：带 domain 参数 + 偶发空体重试 + 多 API 基址容灾 */
async function apiGet(path, params = {}, extra = {}) {
  const cfg = await getConfig();
  const bases = cfg.apiBases;
  let lastErr = null;
  for (let baseIdx = 0; baseIdx < bases.length; baseIdx++) {
    const base = bases[baseIdx];
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const qs = new URLSearchParams({ ...params, domain: DOMAIN });
      const url = `${base}${path}?${qs.toString()}`;
      try {
        const res = await axios.get(url, {
          timeout: TIMEOUT, validateStatus: () => true,
          responseType: 'text', transformResponse: [(d) => d],
          headers: headers(cfg.hostUsed),
          ...proxyConfig(),
        });
        // 先解析 body：403 状态 + body code=40301 就是游客配额耗尽，必须先于状态判断
        let json = null;
        try { json = typeof res.data === 'string' ? JSON.parse(res.data) : res.data; } catch (_) {}
        if (json && json.code === 40301) {
          const err = new Error(`API code=40301 ${json.message || '游客配额耗尽'}`);
          err.code = 40301; err.data = json.data;
          throw err; // 立即上抛交给 play() 轮换 device-id
        }
        if (res.status !== 200) { lastErr = new Error(`HTTP ${res.status}`); continue; }
        if (!json || json.code !== 0) {
          const code = json && json.code;
          const err = new Error(`API code=${code} ${json && (json.error || json.message) || ''}`);
          err.code = code; err.data = json && json.data;
          if (code === 40301) throw err;
          lastErr = err; continue;
        }
        return json.data;
      } catch (e) { lastErr = e; }
    }
  }
  throw lastErr || new Error(`API 请求失败 ${path}`);
}

/* ---------------- 字段映射 ---------------- */
function fmtDuration(sec) {
  const n = Number(sec || 0);
  if (!n || n < 0) return '';
  const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = Math.floor(n % 60);
  const pad = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
function vodFromItem(it) {
  return {
    vod_id: String(it && it.id || ''),
    vod_name: text(it && (it.title || it.original_title), '未命名'),
    vod_pic: text(it && (it.cover || it.cover_url || it.cover_v)),
    vod_remarks: fmtDuration(it && (it.duration || it.video_duration_ms / 1000)),
    vod_content: text(it && (it.excerpt || it.description)),
    vod_actor: text(it && it.author_name),
    vod_year: it && it.published_at ? String(it.published_at).slice(0, 4) : '',
    vod_tag: text(it && it.categories),
  };
}
function pageResult(data, page) {
  const list = ((data && data.list) || []).map(vodFromItem).filter((x) => x.vod_id);
  const total = Number(data && data.total) || list.length;
  const size = Number(data && data.size) || PAGE_SIZE;
  return {
    page,
    pagecount: total ? Math.max(1, Math.ceil(total / Math.max(1, size))) : page + (list.length >= size ? 1 : 0),
    total, limit: size, list,
  };
}

/* ---------------- 五方法 ---------------- */
async function home(params, context) {
  const p = params || {};
  const page = Math.max(1, Number(p.page || p.pg || 1));
  try {
    const [nav, reco] = await Promise.allSettled([
      apiGet('/category/nav'),
      apiGet('/home/reco', { size: String(PAGE_SIZE) }),
    ]);
    const navItems = (nav.status === 'fulfilled' && nav.value && nav.value.items) || [];
    const classes = [{ type_id: 'home', type_name: '精选' }];
    for (const it of navItems) {
      if (it.type === 'page' && it.page === 'home') continue;
      if (it.type === 'category' && it.slug) classes.push({ type_id: `cat:${it.slug}`, type_name: it.label || it.slug });
    }
    const list = (reco.status === 'fulfilled' ? pageResult(reco.value, page).list : []);
    log('info', `home class=${classes.length} list=${list.length}`);
    return { class: classes, filters: {}, page, pagecount: page + (list.length >= PAGE_SIZE ? 1 : 0), total: list.length, limit: PAGE_SIZE, list };
  } catch (e) {
    log('error', `home 失败: ${e.message}`);
    return { class: [], filters: {}, page: 1, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

async function category(params, context) {
  const p = params || {};
  let tid = String(p.categoryId || p.type_id || p.tid || p.id || '').trim();
  const page = Math.max(1, Number(p.page || p.pg || 1));
  const ext = (p.filters || p.extend || p.ext || {}) || {};
  const sort = text(ext.sort || p.sort, 'new');
  try {
    // 动态取导航分类，保证 type_id ↔ 真实 slug 一致
    let classes = [];
    try {
      const nav = await apiGet('/category/nav');
      for (const it of (nav && nav.items) || []) {
        if (it.type === 'category' && it.slug) classes.push({ type_id: `cat:${it.slug}`, type_name: it.label || it.slug });
      }
    } catch (_) {}
    if (!tid || tid === 'home') tid = classes[0] ? classes[0].type_id : 'cat:gouchang';
    const cat = tid.startsWith('cat:') ? tid.slice(4) : tid;
    const data = await apiGet('/content', {
      content_type: 'video', cat, page: String(page), size: String(PAGE_SIZE), sort,
    });
    const result = pageResult(data, page);
    log('info', `category ${tid} page=${page} sort=${sort} list=${result.list.length} total=${result.total}`);
    return {
      class: classes.length ? classes : undefined,
      filters: { sort: [{ key: 'sort', name: '排序', init: sort,
        value: [{ name: '最新', value: 'new' }, { name: '最热', value: 'hot' }] }] },
      ...result,
    };
  } catch (e) {
    log('error', `category ${tid} 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

async function search(params, context) {
  const p = params || {};
  const kw = text(p.keyword || p.wd || p.key || p.q);
  const page = Math.max(1, Number(p.page || p.pg || 1));
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const data = await apiGet('/search', { wd: kw, page: String(page), size: String(PAGE_SIZE) });
    const result = pageResult(data, page);
    log('info', `search "${kw}" page=${page} list=${result.list.length} total=${result.total}`);
    return result;
  } catch (e) {
    log('error', `search "${kw}" 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params, context) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = text(p.videoId || p.vod_id || p.id);
  if (!raw) return { list: [] };
  try {
    const data = await apiGet('/play', { token: raw });
    const c = (data && data.content) || {};
    const player = c.player || {};
    const playToken = text(player.play);
    const sources = [];
    if (playToken && player.available !== false) {
      sources.push({ name: '默认线路', episodes: [{ name: '正片', playId: playToken }] });
    }
    const vod = vodFromItem(c);
    vod.vod_id = raw;
    vod.vod_name = text(c.original_title || c.title, vod.vod_name);
    vod.vod_content = text(c.description || c.excerpt || c.body);
    vod.vod_pic = text(player.poster || c.cover_url_full || c.cover_url || vod.vod_pic);
    vod.vod_play_from = sources.map((s) => s.name).join('$$$');
    vod.vod_play_url = sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$');
    vod.vod_play_sources = sources;
    log('info', `detail ${raw} title="${vod.vod_name.slice(0, 30)}" playToken=${playToken || '-'}`);
    return { list: [vod] };
  } catch (e) {
    log('error', `detail ${raw} 失败: ${e.message}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = text(p.playId || p.id || p.url);
  if (!raw) return { urls: [], flag: '默认', header: {}, parse: 1, danmaku: '' };
  if (/^https?:\/\//i.test(raw) && /\.(?:m3u8|mp4)(?:[?#]|$)/i.test(raw)) {
    return { url: raw, urls: [{ name: '正片', url: raw }], flag: '默认', header: {}, parse: 0, danmaku: '' };
  }
  try {
    let data = null;
    for (let attempt = 0; attempt <= QUOTA_RETRY; attempt++) {
      try {
        data = await apiGet('/play-url', { ref: raw });
        break;
      } catch (e) {
        if (e && e.code === 40301 && attempt < QUOTA_RETRY) {
          log('info', `play ${raw} 游客配额用完(40301，按 IP 计每日 3 部)，轮换 device-id 重试 ${attempt + 1}/${QUOTA_RETRY}`);
          DEVICE_ID = newDeviceId();
          continue;
        }
        if (e && e.code === 40301) {
          log('warn', `play ${raw} 游客配额已用完（每日 3 部，按 IP 计）。解决：配 RB_AUTH=登录 Bearer Token（登录后不限）或 RB_PROXY=换出口 IP，或次日重置`);
        }
        throw e;
      }
    }
    const url = text(data && data.play_url);
    if (!url) {
      log('error', `play ${raw} 无 play_url`);
      return { urls: [], flag: '默认', header: {}, parse: 1, danmaku: '' };
    }
    log('info', `play ${raw} -> ${url.slice(0, 90)}`);
    return {
      url, urls: [{ name: '正片', url }], flag: '默认',
      header: { 'User-Agent': UA, 'Referer': `${API_ORIGIN}/` },
      parse: 0, danmaku: '',
    };
  } catch (e) {
    log('error', `play ${raw} 失败: ${e.message}`);
    return { urls: [], flag: '默认', header: {}, parse: 1, danmaku: '' };
  }
}
