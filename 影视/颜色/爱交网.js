// @name 爱交网
// @author 宝宝巴士
// @description 爱交网(aijiaox.com)：首页/分类/搜索/详情/播放；只用主域+内置域名池轮换(不再从发布页拉取)+软隔离；播放走 POST /videos/{数字ID}/playback 取签名 m3u8；分类名取链接文本(非父分组)，qnlycc.cn/hfdqcn.cn 图床(new2 .webp / pic .jpeg)封面 AES 解密内联(JPEG/PNG/WebP/GIF)；列表封面按slug取详情页高清poster(1672x941,非卡片320x180缩略图)
// @version 1.2.2
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/爱交网.js
// @dependencies axios,cheerio,crypto
/**
 * ============ 爱交网（aijiaox.com）OmniBox 采集源 ============
 *
 * 【站点事实（2026-11-18 实测）】
 *   Vue SPA + 服务端渲染， nginx，域名多且经常更换。
 *   主域 aijiaox.com + 内置备用域（e576.kajiljnx.cc / pages.dev / github.io 等）。
 *   不再从 /contact/ 发布页动态拉取域名（用户要求，浪费请求）。
 *   部分 IP 被 RST：aafd/aijiaox 解析到 103.49.212.243 会 RST，
 *     43.230.144.239 可用 —— 靠内置域名池轮换来兜。
 *
 * 【路由】
 *   首页：/                          卡片 72 个 video-card-item
 *   分类：/category/{slug}/          分页 /category/{slug}/{page}/
 *   标签：/tag/{kw}/
 *   详情：/watch/{slug}/             含 data-video_id（数字，播放要用）
 *   搜索：/search/{关键词}/          分页 /search/{关键词}/{page}/
 *   播放：POST /videos/{数字ID}/playback  body={} → {code:200,data:{streams:{main,hevc}}}
 *         streams.main 就是带 auth_key 的 m3u8 直链（无需签名/cookie）
 *
 * 【卡片】
 *   <article class="video-card-item">
 *     <a href="/watch/{slug}/" class="video-card-link">
 *       <img x-image-loader-url="封面" data-fallback-src="封面" alt="标题">
 *       <div class="video-card-time">1:34</div>
 *       <h3 title="标题" class="video-card-title">标题</h3>
 *
 * 【详情】
 *   <div class="dplayer" data-video_id="19354" data-video_title="..."
 *        data-video_type_name="..." data-poster_url="封面" data-playable="1">
 *   元数据还有 <script type="application/ld+json"> VideoObject（name/description/thumbnailUrl）
 */
const axios = require('axios');
const crypto = require('crypto');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[aijiao]';
const UA = String(process.env.AJ_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HOSTS_CACHE_KEY = 'aijiao:hosts:v1';
const HOSTS_CACHE_TTL = 30 * 24 * 3600;
const REQ_TIMEOUT = Math.max(5000, Number(process.env.AJ_TIMEOUT || 15000) || 15000);

/** 内置域名池（主域不可达时轮换兜底）。不再从发布页动态拉取新域名。 */
const BUILTIN_HOSTS = String(process.env.AJ_NO_BUILTIN || '') === '1' ? [] : [
  'https://e576.kajiljnx.cc',
  'https://aijiaox.com',
  'https://aafd.shsivadqh.com',
  // 注意：aijiaowang1.pages.dev / .github.io 是"最新地址"发布页（约 770B，无 video-card-item），
  // 不是内容站。曾因它们能连上被 markAlive 置顶，导致首页/搜索恒 0 条，故从域名池移除。
];
const SEED_HOST = String(process.env.AJ_HOST || '').trim();

let HOST_POOL = (() => {
  const extra = String(process.env.AJ_HOSTS || '').split(',')
    .map((x) => normalizeOriginRaw(x)).filter(Boolean);
  const seeds = SEED_HOST ? [normalizeOriginRaw(SEED_HOST)] : [];
  return uniq([...seeds, ...extra, ...BUILTIN_HOSTS]);
})();
let HOST = HOST_POOL[0];
let HOST_POOL_READY = false;
const health = Object.create(null);

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) {
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
}
function uniq(a) { return Array.from(new Set(a)); }
function normalizeOriginRaw(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try { return new URL(s).origin.replace(/\/+$/, ''); }
  catch (_) { return s.replace(/\/+$/, ''); }
}
function isEnvError(msg) {
  return /ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|0\.0\.0\.0|socket hang up|timeout|超时/i.test(String(msg || ''));
}

/* ---------------- HTTP ---------------- */
function makeHttp(timeout) {
  return axios.create({
    timeout,
    validateStatus: () => true,
    headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
    // 站点有两个解析 IP，其中一个常被 RST；axios 走系统 DNS，靠域名池轮换兜底
  });
}

async function fetchText(url, options = {}) {
  const client = makeHttp(options.timeout || REQ_TIMEOUT);
  const headers = { Referer: options.referer || `${HOST}/`, ...(options.headers || {}) };
  const res = await client.get(url, { headers, responseType: 'text' });
  if (res.status >= 400) throw new Error(`HTTP ${res.status} @ ${url}`);
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');
}

async function fetchJson(url, options = {}) {
  const client = makeHttp(options.timeout || REQ_TIMEOUT);
  const headers = { Referer: options.referer || `${HOST}/`, 'Content-Type': 'application/json', Accept: 'application/json', ...(options.headers || {}) };
  const method = (options.method || 'get').toLowerCase();
  const res = method === 'post'
    ? await client.post(url, options.body || {}, { headers })
    : await client.get(url, { headers });
  if (res.status >= 400) throw new Error(`HTTP ${res.status} @ ${url}`);
  return typeof res.data === 'object' ? res.data : JSON.parse(res.data || '{}');
}

function absUrl(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('//')) return `https:${value}`;
  try { return new URL(value, `${HOST}/`).toString(); }
  catch (_) { return value; }
}

/* ---------------- 封面处理 ----------------
 * pic.qnlycc.cn / pic.hfdqcn.cn 返回 AES-128-CBC 密文（binary/octet-stream），需解密内联；
 * new2.qnlycc.cn / new2.hfdqcn.cn 的 .webp 变体同样是密文（解密后多为 GIF/PNG）。
 * 图床域名会换，isEncryptedCover 同时识别已知域名与 /upload.../ 路径；
 * resolveCover 取回字节后先判明文魔数，明文图仍直连，不会误伤。
 */
const COVER_AES_KEY = Buffer.from('f5d965df75336270', 'latin1');
const COVER_AES_IV = Buffer.from('97b60394abc2fbe1', 'latin1');
const COVER_INLINE = process.env.AJ_COVER_INLINE !== '0';
// 列表封面高清化：首页/分类/搜索的卡片图只有 320×180，详情页 data-poster_url 才是高清（实测 1672×941）。
// 两者文件名不同、首页 HTML 未内嵌高清 URL，只能按 slug 请求详情页取高清 poster 再内联。
// AJ_HD_LIST_COVER=0 可关闭（退回卡片缩略图，省流量）。
const HD_LIST_COVER = process.env.AJ_HD_LIST_COVER !== '0';
const HD_COVER_CONC = Math.max(2, Math.min(10, Number(process.env.AJ_HD_COVER_CONC || 8) || 8));
const coverCache = new Map();
const posterCache = new Map(); // slug -> 详情页高清 poster URL（'' 表示无/失败）
function decryptAesImage(buf) {
  try {
    const d = crypto.createDecipheriv('aes-128-cbc', COVER_AES_KEY, COVER_AES_IV);
    const out = Buffer.concat([d.update(buf), d.final()]);
    if (out.length > 100 && out[0] === 0xff && out[1] === 0xd8) return `data:image/jpeg;base64,${out.toString('base64')}`;
    if (out.slice(0, 8).toString('hex') === '89504e470d0a1a0a') return `data:image/png;base64,${out.toString('base64')}`;
    // WebP：RIFF....WEBP
    if (out.slice(0, 4).toString() === 'RIFF' && out.slice(8, 12).toString() === 'WEBP') return `data:image/webp;base64,${out.toString('base64')}`;
    // GIF：new2 的 .webp 变体解密后实测是 GIF89a（GIF8），旧版漏判 → 封面空
    if (out.slice(0, 4).toString() === 'GIF8') return `data:image/gif;base64,${out.toString('base64')}`;
  } catch (_) {}
  return '';
}
function isEncryptedCover(url) {
  // 图床域名频繁更换：qnlycc.cn（旧）→ hfdqcn.cn（2026-12-14 实测）。
  // 两个域的 .webp/.jpeg 都是 AES-128-CBC 密文（binary/octet-stream）。
  // 除已知域名外，凡 /upload.../ 路径的图也按密文处理，域名再变也能自适应；
  // resolveCover 取回字节后会先判明文魔数，明文图仍直连，不会误伤。
  return /(qnlycc|hfdqcn)\.cn/i.test(String(url || '')) || /\/(?:upload-images|upload)\//i.test(String(url || ''));
}
async function resolveCover(url) {
  const u = absUrl(url);
  if (!u || !COVER_INLINE || !/^https?:/i.test(u)) return u;
  if (!isEncryptedCover(u)) return u; // 明文图床直连
  if (coverCache.has(u)) return coverCache.get(u);
  const client = makeHttp(10000);
  for (let attempt = 0; attempt < 2; attempt++) { // 图床偶发抖动，重试一次提升内联率
    try {
      const res = await client.get(u, {
        headers: { 'User-Agent': UA, Referer: `${HOST}/` },
        responseType: 'arraybuffer',
      });
      if (res.status === 200 && res.data) {
        const buf = Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data);
        // 已是可直接显示的图片则直连
        const plain = (buf[0] === 0xff && buf[1] === 0xd8)
          || (buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a')
          || (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP');
        if (plain) { coverCache.set(u, u); return u; }
        const inline = decryptAesImage(buf);
        if (inline) { coverCache.set(u, inline); return inline; }
      }
    } catch (_) {}
  }
  coverCache.set(u, u);
  return u;
}
/** 取详情页高清 poster（slug -> data-poster_url），失败退回卡片缩略图 */
async function fetchHdPoster(slug) {
  if (!slug || !HD_LIST_COVER) return '';
  if (posterCache.has(slug)) return posterCache.get(slug);
  try {
    const html = await fetchText(`${HOST}/watch/${slug}/`, { timeout: Math.min(REQ_TIMEOUT, 10000) });
    const m = html && html.match(/data-poster_url="([^"]+)"/);
    const u = m ? absUrl(m[1]) : '';
    posterCache.set(slug, u);
    if (u) log('info', `列表封面高清化 ${slug}: ${u.slice(0, 90)}`);
    return u;
  } catch (_) {
    posterCache.set(slug, '');
    return '';
  }
}
async function fillCovers(list) {
  if (!COVER_INLINE || !Array.isArray(list)) return list;
  let idx = 0;
  const workers = Array.from({ length: Math.min(HD_LIST_COVER ? HD_COVER_CONC : 4, list.length) }, async () => {
    while (idx < list.length) {
      const i = idx++;
      const item = list[i];
      if (HD_LIST_COVER && item.vod_id) {
        const hd = await fetchHdPoster(item.vod_id);
        if (hd) item.vod_pic = hd; // 详情页高清 poster 覆盖卡片缩略图
      }
      item.vod_pic = await resolveCover(item.vod_pic);
    }
  });
  await Promise.all(workers);
  return list;
}
function stripHtml(text) {
  return String(text || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ').trim();
}
function dedupeBy(list, keyFn) {
  const seen = new Set(); const out = [];
  for (const item of list || []) {
    const k = keyFn(item);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(item);
  }
  return out;
}

/* ---------------- 域名池 ---------------- */
async function restoreHostCache() {
  if (HOST_POOL_READY) return;
  HOST_POOL_READY = true;
  try {
    const saved = await OmniBox.getCache(HOSTS_CACHE_KEY);
    let obj = saved;
    if (typeof saved === 'string') { try { obj = JSON.parse(saved); } catch (_) { obj = null; } }
    if (!obj || typeof obj !== 'object') return;
    // 只恢复「成功置顶」的 active 顺序（限于现有主域+内置池），
    // 不再把缓存里历史由发布页发现的域名并入池。
    if (typeof obj.active === 'string') {
      const a = normalizeOriginRaw(obj.active);
      const idx = HOST_POOL.indexOf(a);
      if (idx > 0) { HOST_POOL.splice(idx, 1); HOST_POOL.unshift(a); }
      HOST = HOST_POOL[0];
    }
    log('info', `使用主域+内置域名池 ${HOST_POOL.length} 个，当前=${HOST}（不再从发布页拉取）`);
  } catch (_) {}
}

function schedulePersist() {
  Promise.resolve(OmniBox.setCache(HOSTS_CACHE_KEY, {
    at: Date.now(), active: HOST, hosts: HOST_POOL.slice(),
    dead: Object.keys(health).filter((h) => health[h] && health[h].dead),
  }, HOSTS_CACHE_TTL)).catch(() => {});
}

function markAlive(host) {
  if (!host) return;
  health[host] = { fail: 0, dead: false, okAt: Date.now() };
  if (HOST !== host) { log('info', `切换到域名 ${host}`); HOST = host; }
  const idx = HOST_POOL.indexOf(host);
  if (idx > 0) { HOST_POOL.splice(idx, 1); HOST_POOL.unshift(host); }
  schedulePersist();
}
function markDead(host, reason) {
  if (!host) return;
  const msg = String(reason || '');
  const h = health[host] || (health[host] = { fail: 0 });
  if (isEnvError(msg)) { h.envFail = (h.envFail || 0) + 1; return; }
  h.fail = (h.fail || 0) + 1;
  if (h.fail >= 2 && !h.dead) {
    h.dead = true; h.deadAt = Date.now();
    const idx = HOST_POOL.indexOf(host);
    if (idx >= 0 && HOST_POOL.length > 1) { HOST_POOL.splice(idx, 1); HOST_POOL.push(host); }
    if (HOST === host) {
      const next = HOST_POOL.find((x) => !(health[x] && health[x].dead));
      if (next) HOST = next;
    }
    log('info', `${host} 连续失败 ${h.fail} 次，隔离到池尾`);
    schedulePersist();
  }
}

/** 统一请求：轮换域名；全部失败时仅在域名池内再试一轮（固定域名池，不拉发布页） */
async function requestHtml(path, options = {}) {
  await restoreHostCache();
  const tryRound = async (hosts) => {
    let lastErr = null;
    for (const host of hosts) {
      try {
        const html = await fetchText(`${host}${path}`, { ...options, referer: `${host}/` });
        // 只判断长度>=200 会把「最新地址」发布页（约 770B，无内容）误判为成功并置顶，
        // 导致后续一直请求发布页、首页/搜索恒 0 条。这里增加内容特征校验：
        // 首页/分类/搜索返回的 HTML 应含 video-card-item 或 category 链接；否则视为无效域名。
        const looksLikeLanding = html && html.length < 2000
          && !/video-card-item|class="[^"]*category/i.test(html);
        if (html && html.length >= 200 && !looksLikeLanding) { markAlive(host); return html; }
        if (looksLikeLanding) {
          // 发布页不是内容站，立即隔离（无需等 2 次），避免污染缓存和轮换
          const h = health[host] || (health[host] = { fail: 0 });
          h.fail = 2; markDead(host, 'landing-page');
          log('info', `${host} 是发布页（无内容），已隔离`);
        } else {
          lastErr = new Error(`空响应(${html.length}B)`);
          markDead(host, lastErr.message);
        }
      } catch (e) {
        lastErr = e;
        log('info', `${host}${path} 失败: ${e.message.slice(0, 80)}`);
        markDead(host, e.message);
      }
    }
    throw lastErr || new Error('请求失败');
  };
  const order = () => {
    const rest = HOST_POOL.filter((h) => h !== HOST);
    const alive = rest.filter((h) => !(health[h] && health[h].dead));
    const dead = rest.filter((h) => health[h] && health[h].dead);
    return [HOST, ...alive, ...dead];
  };
  try { return await tryRound(order()); }
  catch (first) {
    // 全部域名不可达：不再从发布页拉取新域名，仅在域名池内再重试一轮
    try { return await tryRound(order()); }
    catch (_) { throw first; }
  }
}

/* ---------------- 列表解析 ---------------- */
function parseCards(html) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const list = [];
  $('article.video-card-item').each((_, el) => {
    const $el = $(el);
    const href = $el.find('a.video-card-link').first().attr('href') || '';
    const slug = (href.match(/\/watch\/([A-Za-z0-9_-]+)\//) || [])[1] || '';
    if (!slug) return;
    // 取真正的封面 img（排除 alt 含「横幅」或 loading 占位图）
    let img = $el.find('img').first();
    $el.find('img').each((_, im) => {
      const alt = String($(im).attr('alt') || '');
      const src = String($(im).attr('x-image-loader-url') || $(im).attr('data-fallback-src') || '');
      if (/横幅|banner|loading/i.test(alt) || /loading\.gif|placeholder/i.test(src)) return;
      img = $(im);
      return false;
    });
    // 封面优先级：data-fallback-src(pic.qnlycc.cn 原图，清晰) > x-image-loader-url(new2 .webp 缩略图，糊)
    // 实测同一张封面：webp 版解密后 6KB，原图版 14.8KB（约 2.5 倍）
    const pic = img.attr('data-fallback-src') || img.attr('x-image-loader-url') || img.attr('data-original') || img.attr('src') || '';
    const title = stripHtml($el.find('h3.video-card-title').first().attr('title') || img.attr('alt') || $el.find('h3.video-card-title').first().text());
    const remarks = stripHtml($el.find('.video-card-time').first().text());
    if (!title) return;
    list.push({ vod_id: slug, vod_name: title, vod_pic: absUrl(pic), vod_remarks: remarks });
  });
  return dedupeBy(list, (x) => x.vod_id);
}

/**
 * 官网二级菜单（2026-11-22 实测 e576.kajiljnx.cc）：7 个分组 + 49 个子分类。
 * 硬编码而非动态解析：站点常有跳转/CDN 波动，动态抓易失败；且与官网展示一致。
 */
const CATEGORY_GROUPS = [
  { id: 'group:remen', name: '热门', subs: [
    ['口交口爆','blowjob'],['粉嫩萝莉','luoli'],['乳交奶水','paizuri'],['潮吹喷水','chaochui'],
    ['肛交爆菊','gangjiao'],['母乳奶水','muru'],['无套内射','neishe'],['多P群交','qunjiao'],
    ['手交控射','ziwei'],['足控足交','footjob'],
  ]},
  { id: 'group:zhifu', name: '制服诱惑', subs: [
    ['空姐','kongjie'],['护士装','hushizhuang'],['兔女郎','bunnygirl'],['女仆装','maid'],
    ['JK','jk'],['警服','jingfu'],['瑜伽裤','yujiaku'],['旗袍','qipao'],
  ]},
  { id: 'group:wanghong', name: '反差网红', subs: [
    ['玩偶姐姐','hongkongdoll'],['台北娜娜','taipeinana'],['桥本香菜','qiaobenxiangcai'],
    ['饼干姐姐','bingganjiejie'],['创可贴贴','77bandage'],['绯红小猫','kittyxkum'],['其他网红','qitawanghong'],
  ]},
  { id: 'group:jpav', name: '日本AV', subs: [
    ['高清AV','gqav'],['素人FC2','srfc2'],
  ]},
  { id: 'group:chuandui', name: '国产传媒', subs: [
    ['糖心Vlog','tangxin'],['精东影业','jingdong'],['麻豆传媒','madouchuanmei'],
    ['果冻传媒','guodongchuanmei'],['天美传媒','tianmeichuanmei'],['星空传媒','xingkongchuanmei'],
    ['杏吧原创','xingbayuanchuang'],['萝莉社','luolishe'],['91制片厂','91zhipianchang'],['Swag','swag'],
  ]},
  { id: 'group:oumei', name: '欧美精选', subs: [
    ['汝工作室','banana-fever'],['Tushy','tushy'],['捷克搭讪','czech-pickup'],['BBC','bbc'],
    ['啄木鸟','woodpecker'],['出租车','chuzuche'],['跨性别','trans'],
  ]},
  { id: 'group:duanju', name: 'AI短剧', subs: [
    ['小说短剧','xsdj'],['武侠短剧','wxdj'],['都市短剧','dsdj'],['漫改短剧','mgdj'],['单体短剧','dtdj'],
  ]},
];
// 【2026-12】分类栏只保留 6 个题材分组：
//   · 已去掉「全部最新」（/category/all/ 无数据）
//   · 也去掉「热门」——首页展示的就是热门内容，分类栏再放一个「热门」属于重复入口。
//     注意 group:remen 仍保留在 CATEGORY_GROUPS 内（首页数据源 + all 兜底都用它），
//     只是不再出现在分类栏里。
const HIDDEN_CLASS_IDS = new Set(['group:remen']);
const TOP_CLASSES = CATEGORY_GROUPS
  .filter((g) => !HIDDEN_CLASS_IDS.has(g.id))
  .map((g) => ({ type_id: g.id, type_name: g.name }));
function buildClassFilters() {
  const filters = {};
  for (const g of CATEGORY_GROUPS) {
    if (HIDDEN_CLASS_IDS && HIDDEN_CLASS_IDS.has(g.id)) continue; // 与分类栏保持一致
    filters[g.id] = [{
      key: 'sub', name: '子分类', init: '',
      value: [{ name: '全部', value: '' }, ...g.subs.map(([name, slug]) => ({ name, value: slug }))],
    }];
  }
  return filters;
}
function pickSubCategory(params) {
  const p = params || {};
  for (const key of ['filters', 'extend', 'ext', 'filter']) {
    let v = p[key];
    if (!v) continue;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    if (!v || typeof v !== 'object') continue;
    const sub = v.sub ?? v['子分类'];
    const slug = String(Array.isArray(sub) ? (sub[0] || '') : (sub || '')).trim();
    if (/^[a-z0-9_-]+$/i.test(slug)) return slug;
  }
  return '';
}

function parseCategories(html) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const seen = new Set();
  const out = [];
  $('a[href*="/category/"]').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href') || '';
    const m = href.match(/\/category\/([a-z0-9-]+)\//i);
    if (!m) return;
    const slug = m[1];
    // data-navigation_name 是父分组（全是「热门」），真实分类名在链接文本里
    let name = stripHtml($a.text() || '');
    const navName = stripHtml($a.attr('data-navigation_name') || '');
    if (!name || /^(热门|最新|推荐|精选)$/.test(name) || /^[a-z0-9-]+$/i.test(name)) {
      name = navName && !/^(热门|最新|推荐|精选)$/.test(navName) ? navName : '';
    }
    if (!name || seen.has(slug)) return;
    if (/^\d+$/.test(slug)) return;
    seen.add(slug);
    out.push({ type_id: slug, type_name: name });
  });
  return out.slice(0, 60);
}

/** 末页：向后探一页，无卡片则是末页 */
async function estimatePageCount(slug, page, html, count) {
  const m = [...String(html || '').matchAll(new RegExp(`/category/${slug}/(\\d+)/`, 'gi'))].map((x) => Number(x[1]));
  let maxPage = m.length ? Math.max(...m) : page;
  if (!count) return Math.max(page, maxPage);
  if (maxPage > page) return maxPage;
  try {
    const next = await requestHtml(`/category/${slug}/${page + 1}/`);
    if (parseCards(next).length) return page + 1;
  } catch (_) {}
  return page;
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const html = await requestHtml('/');
    // 官网同款二级菜单（硬编码，7 分组 + filters 子分类）
    const classList = [...TOP_CLASSES];
    const filters = buildClassFilters();
    const list = await fillCovers(parseCards(html).slice(0, 60));
    log('info', `home class=${classList.length} list=${list.length} filters=${Object.keys(filters).length}`);
    return { class: classList, list, filters };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, list: [], filters: buildClassFilters() };
  }
}

async function category(params) {
  const p = params || {};
  let slug = String(p.categoryId || p.type_id || p.tid || '').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  const sub = pickSubCategory(p);
  if (sub) slug = sub;
  else if (/^group:/i.test(slug)) {
    const g = CATEGORY_GROUPS.find((x) => x.id === slug);
    slug = (g && g.subs[0]) ? g.subs[0][1] : '';
  }
  // 兼容旧引用：all 已不再作为分类出现，落到「热门」首个子类
  if (!slug || /^all$/i.test(slug)) {
    const g = CATEGORY_GROUPS.find((x) => x.id === 'group:remen') || CATEGORY_GROUPS[0];
    slug = (g && g.subs[0]) ? g.subs[0][1] : '';
  }
  if (!slug) return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const path = page > 1 ? `/category/${slug}/${page}/` : `/category/${slug}/`;
    const html = await requestHtml(path);
    const list = await fillCovers(parseCards(html));
    const pagecount = await estimatePageCount(slug, page, html, list.length);
    log('info', `category ${slug} page=${page} list=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * list.length, limit: list.length, list };
  } catch (e) {
    log('error', `category ${slug} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = p.videoId || p.vod_id || p.id || '';
  const slug = String(Array.isArray(raw) ? raw[0] : raw).trim();
  if (!slug) return { list: [] };
  try {
    // 支持传入完整 URL
    const finalSlug = (slug.match(/\/watch\/([A-Za-z0-9_-]+)\//) || [])[1] || slug;
    const html = await requestHtml(`/watch/${finalSlug}/`);
    const $ = cheerio.load(html, { decodeEntities: false });

    let videoId = $elAttr($, '.dplayer', 'data-video_id');
    if (!videoId) {
      const lm = html.match(/"contentId"\s*:\s*"?(\d+)/) || html.match(/data-video_id="(\d+)"/);
      videoId = lm ? lm[1] : '';
    }
    let vodName = stripHtml($elAttr($, '.dplayer', 'data-video_title'))
      || stripHtml($('.video-card-title').first().text())
      || stripHtml($('h1').first().text());
    vodName = vodName.replace(/[\s'\"`]+$/, '').trim();
    let pic = $elAttr($, '.dplayer', 'data-poster_url') || absUrl($('img').first().attr('x-image-loader-url') || '');
    let content = stripHtml($('.description').first().text()) || stripHtml($('meta[name="description"]').attr('content') || '');
    const typeName = stripHtml($elAttr($, '.dplayer', 'data-video_type_name'));
    const actor = stripHtml($elAttr($, '.dplayer', 'data-video_tag_name'));

    // ld+json 补元信息
    try {
      $('script[type="application/ld+json"]').each((_, el) => {
        const o = JSON.parse($(el).html() || '{}');
        if (o && o['@type'] === 'VideoObject') {
          if (!vodName && o.name) vodName = stripHtml(o.name);
          if (!content && o.description) content = stripHtml(o.description);
          if (o.thumbnailUrl && (!pic || pic.startsWith('http') === false)) pic = absUrl(o.thumbnailUrl);
        }
      });
    } catch (_) {}

    // 本站为单片站：详情页里的 .video-card-item 全是「相关推荐」，不是分集。
    // 真正的分集容器若存在（data-episode / .episode-item）才解析，否则只有正片一条。
    const sources = [];
    const episodes = [];
    $('.episode-item a[href*="/watch/"], .episode-link[href*="/watch/"], a[data-episode][href*="/watch/"]').each((_, a) => {
      const href = $(a).attr('href') || '';
      const m = href.match(/\/watch\/([A-Za-z0-9_-]+)\//);
      if (!m) return;
      const name = stripHtml($(a).attr('title') || $(a).text()) || `第${episodes.length + 1}集`;
      episodes.push({ name, playId: m[1] });
    });
    if (episodes.length) {
      sources.push({ name: '选集', episodes: dedupeBy(episodes, (e) => e.playId) });
    }
    if (videoId) {
      sources.push({ name: '正片', episodes: [{ name: vodName || '正片', playId: `${finalSlug}@${videoId}` }] });
    }
    const playFrom = sources.map((s) => s.name).join('$$$');
    const playUrl = sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$');

    log('info', `detail ${finalSlug} videoId=${videoId} title=${vodName} sources=${sources.length}`);
    return {
      list: [{
        vod_id: finalSlug, vod_name: vodName, vod_pic: await resolveCover(pic), type_name: typeName,
        vod_actor: actor, vod_content: content, vod_remarks: '',
        vod_play_from: playFrom, vod_play_url: playUrl, vod_play_sources: sources,
        vod_video_id: videoId,
      }],
    };
  } catch (e) {
    log('error', `detail ${slug} ${e.message}`);
    return { list: [] };
  }
}

function $elAttr($, sel, attr) {
  try { return String($(sel).first().attr(attr) || ''); } catch (_) { return ''; }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || '').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (!kw) return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const path = page > 1 ? `/search/${encodeURIComponent(kw)}/${page}/` : `/search/${encodeURIComponent(kw)}/`;
    const html = await requestHtml(path);
    const list = await fillCovers(parseCards(html));
    // 搜索页有分页时向后探一页
    let pagecount = page;
    if (list.length) {
      try {
        const np = page > 1 ? `/search/${encodeURIComponent(kw)}/${page + 1}/` : `/search/${encodeURIComponent(kw)}/2/`;
        if (parseCards(await requestHtml(np)).length) pagecount = page + 1;
      } catch (_) {}
    }
    log('info', `search ${kw} page=${page} list=${list.length}`);
    return { page, pagecount, total: pagecount * list.length, limit: list.length, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  let playId = String(p.playId || p.url || '').trim();
  if (!playId) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };

  try {
    // playId 形如 slug@数字ID 或纯 slug（去详情取数字ID）
    let videoId = '';
    let slug = '';
    const at = playId.match(/^([A-Za-z0-9_-]+)@(\d+)$/);
    if (at) { slug = at[1]; videoId = at[2]; }
    else if (/^\d+$/.test(playId)) videoId = playId;
    else {
      const wm = playId.match(/\/watch\/([A-Za-z0-9_-]+)\//);
      slug = wm ? wm[1] : playId;
      const html = await requestHtml(`/watch/${slug}/`);
      videoId = (html.match(/data-video_id="(\d+)"/) || [])[1] || '';
    }
    if (!videoId) throw new Error('未取到数字 videoId');

    // 跨域轮换 POST playback
    let data = null;
    for (const host of HOST_POOL.slice(0, 4)) {
      try {
        const json = await fetchJson(`${host}/videos/${videoId}/playback`, {
          method: 'post', body: {}, timeout: REQ_TIMEOUT, referer: `${host}/watch/${slug || videoId}/`,
        });
        if (json && json.code === 200 && json.data && json.data.streams) { data = json.data; markAlive(host); break; }
      } catch (e) { log('info', `playback ${host} 失败: ${e.message.slice(0, 60)}`); }
    }
    if (!data || !data.streams) throw new Error('playback 未返回流');
    const url = data.streams.main || data.streams.hevc || '';
    if (!url) throw new Error('playback 流为空');
    log('info', `play videoId=${videoId} m3u8=${url.slice(0, 140)}`);
    const header = {
      'User-Agent': UA,
      'Referer': `${HOST}/`,
      'x-cdn-auth': '4aae16c3b20ec822f87518504478bb35',
      'x-cdn-app': '109',
    };
    return { urls: [{ name: '默认线路', url }], flag: 'default', header, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${playId} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
