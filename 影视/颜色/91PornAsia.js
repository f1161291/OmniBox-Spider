/**
 * @name 91PornAsia
 * @version 1.0.1
 * @description 91porn.asia 采集源（WordPress 站：列表/分类/搜索走 /wp-json/wp/v2 REST，封面走 media?include= 批量查询，详情页取 meta itemprop=contentUrl 的 mp4 直链；列表页 HTML 作兜底）
 * @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/91PornAsia.js
 *
 * 环境变量：
 *  - PORN91A_HOST       站点基址（默认 https://91porn.asia）
 *  - PORN91A_UA         User-Agent
 *  - PORN91A_PER_PAGE   每页条数（默认 24，最大 100）
 *  - PORN91A_TIMEOUT    请求超时毫秒（默认 20000）
 *  - PORN91A_CACHE_TTL  详情页缓存秒数（默认 1800；0 关闭）
 *
 * 站点要点（已实测）：
 *  - WP REST 可用：/wp-json/wp/v2/posts?per_page=&page=&_fields=id,date,slug,link,title,featured_media
 *    分类过滤 &categories={id}，搜索 &search={kw}；响应头 X-WP-TotalPages 给总页数
 *    （page 超出范围时返回 400 rest_post_invalid_page_number，需当空页处理）
 *  - 封面：/wp-json/wp/v2/media?include=id1,id2&per_page=100&_fields=id,source_url,media_details（一次可查 100 个）
 *    列表/详情默认给 -scaled 缩略图（400×225），这里取 media_details.original_image 原图文件名（同目录拼接）
 *    还原原图 URL（如 739×415），无 original_image 时退回 source_url（v1.0.1 起）
 *  - 详情：REST 的 content 里没有视频地址，必须取详情页 HTML，`<meta itemprop="contentUrl" content="https://cdn.91porn.asia/...mp4">`
 *    备用：iframe `player-x.php?q=base64(...)` 解码后是 `[video ...][source src="..."][/video]` 短代码，也含同一个 mp4
 *  - mp4 直链实测 200 video/mp4，无签名、无防盗链（带 Referer 与不带都 200），parse=0
 *  - 站点根路径详情链接 301 到 /zh/{slug}/，REST 返回的 link 已经是 /zh/ 版本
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

const SCRIPT_VERSION = '1.0.1';
const BASE = String(process.env.PORN91A_HOST || 'https://91porn.asia').replace(/\/+$/, '');
const UA = process.env.PORN91A_UA
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PER_PAGE = Math.max(1, Math.min(100, parseInt(process.env.PORN91A_PER_PAGE || '24', 10) || 24));
const TIMEOUT = parseInt(process.env.PORN91A_TIMEOUT || '20000', 10) || 20000;
const CACHE_TTL = parseInt(process.env.PORN91A_CACHE_TTL || '1800', 10);

const HEADER = {
  'User-Agent': UA,
  'Referer': `${BASE}/`,
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

// 分类：取自 /wp-json/wp/v2/categories（count>=10），type_id 为 WP 分类 ID
const CLASSES = [
  { type_id: 'latest', type_name: '最新' },
  { type_id: '1138', type_name: '国产 AV' },
  { type_id: '1563', type_name: 'China AV' },
  { type_id: '367', type_name: '中国' },
  { type_id: '1567', type_name: 'China' },
  { type_id: '273', type_name: '制服诱惑' },
  { type_id: '3271', type_name: 'Censored' },
  { type_id: '4316', type_name: '素人' },
  { type_id: '6918', type_name: '探花' },
  { type_id: '1476', type_name: '巨乳' },
  { type_id: '267', type_name: 'Big Breasts' },
  { type_id: '1156', type_name: 'Cosplay' },
  { type_id: '271', type_name: '中出' },
  { type_id: '1135', type_name: 'Creampie' },
  { type_id: '1130', type_name: '人妻' },
  { type_id: '4668', type_name: '女友' },
  { type_id: '276', type_name: 'JAV' },
  { type_id: '265', type_name: 'Wife' },
  { type_id: '278', type_name: 'Uncensored' },
  { type_id: '1480', type_name: '无码' },
  { type_id: '4632', type_name: 'Footie' },
  { type_id: '272', type_name: '多P' },
  { type_id: '4479', type_name: 'Girlfriend' },
  { type_id: '1561', type_name: 'Gangbang' },
  { type_id: '4733', type_name: 'Slut' },
  { type_id: '1478', type_name: '日本 JAV' },
  { type_id: '270', type_name: 'Onlyfans' },
  { type_id: '4670', type_name: '足脚' },
  { type_id: '1565', type_name: 'Onlyfans(中)' },
  { type_id: '275', type_name: 'Europe' },
  { type_id: '7895', type_name: '91porn' },
  { type_id: '7893', type_name: '國產AV' },
  { type_id: '7899', type_name: '极品反差' },
  { type_id: '4341', type_name: 'Mother' },
  { type_id: '7901', type_name: '高潮' },
  { type_id: '6336', type_name: 'Braless' },
  { type_id: '4672', type_name: '继母' },
  { type_id: '1128', type_name: '欧美' },
];

// ---------- 日志（宿主面板 + stderr 双写，禁止 stdout） ----------
async function log(level, message) {
  try { process.stderr.write(`[${level}] ${message}\n`); } catch (_) {}
  if (OmniBox && typeof OmniBox.log === 'function') {
    try { Promise.resolve(OmniBox.log(level, message)).catch(() => {}); } catch (_) {}
  }
}

// ---------- 原生 HTTP（gzip/br/deflate + 3xx 跟随） ----------
function httpGet(urlStr, opts, depth) {
  opts = opts || {};
  depth = depth || 0;
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;
    const headers = Object.assign({
      'User-Agent': UA,
      'Accept': 'application/json, text/html;q=0.9, */*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': `${BASE}/`,
    }, opts.headers || {});
    const req = client.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: opts.method || 'GET',
      headers,
      timeout: opts.timeout || TIMEOUT,
      rejectUnauthorized: false,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && depth < 5) {
        res.resume();
        const next = new URL(res.headers.location, u.href).href;
        return httpGet(next, opts, depth + 1).then(resolve).catch(reject);
      }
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
        resolve({ statusCode: res.statusCode || 0, headers: res.headers || {}, body: buf.toString('utf8') });
      });
    });
    req.on('error', (e) => reject(e));
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} reject(new Error('timeout')); });
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

// ---------- 小工具 ----------
function decodeHtml(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(s) {
  return decodeHtml(String(s || '').replace(/<[^>]*>/g, ' '));
}

function pageOf(params) {
  const p = parseInt((params && (params.page || params.pg)) || '1', 10);
  return Number.isFinite(p) && p > 0 ? p : 1;
}

// ---------- WP REST ----------
async function wpGet(path, params) {
  const qs = Object.keys(params || {})
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`)
    .join('&');
  const url = `${BASE}/wp-json/wp/v2/${path}${qs ? `?${qs}` : ''}`;
  const r = await httpGet(url, { headers: { 'Accept': 'application/json' } });
  let json = null;
  try { json = JSON.parse(r.body); } catch (_) {}
  return { statusCode: r.statusCode, headers: r.headers, body: r.body, json, url };
}

// 取一页文章（REST）。返回 { posts, totalPages, total, invalidPage }
async function fetchPosts(opts) {
  opts = opts || {};
  const page = opts.page || 1;
  const params = {
    per_page: opts.perPage || PER_PAGE,
    page,
    _fields: 'id,date,slug,link,title,featured_media',
  };
  if (opts.categories) params.categories = opts.categories;
  if (opts.search) params.search = opts.search;
  const r = await wpGet('posts', params);
  const totalPages = parseInt(r.headers['x-wp-totalpages'] || '0', 10) || 0;
  const total = parseInt(r.headers['x-wp-total'] || '0', 10) || 0;
  if (Array.isArray(r.json)) {
    return { posts: r.json, totalPages: totalPages || 1, total, invalidPage: false, statusCode: r.statusCode };
  }
  // 页码越界：WP 返回 400 + rest_post_invalid_page_number，属于正常空页
  const code = r.json && r.json.code ? String(r.json.code) : '';
  const invalidPage = r.statusCode === 400 || /invalid_page_number|rest_post_invalid/i.test(code) || /rest_post_invalid_page_number/i.test(r.body || '');
  await log('warn', `REST posts 非数组 page=${page} status=${r.statusCode} code=${code} invalidPage=${invalidPage}`);
  return { posts: [], totalPages: totalPages || 0, total, invalidPage, statusCode: r.statusCode };
}

// 高清封面：WP 的 source_url 常是 -scaled 缩略图（400px），media_details.original_image 是原图文件名
function hdCoverUrl(m) {
  if (!m) return '';
  const su = String(m.source_url || '');
  if (!su) return '';
  const oi = m.media_details && m.media_details.original_image;
  const file = oi && (typeof oi === 'string' ? oi : (oi.file || ''));
  if (!file) return su;
  try {
    const u = new URL(su);
    const dir = u.pathname.replace(/[^/]*$/, '');
    return u.origin + dir + encodeURIComponent(file);
  } catch (_) {
    return su;
  }
}

// 批量取封面（media?include=，一次最多 100）
async function fetchCovers(ids) {
  const map = {};
  const list = Array.from(new Set((ids || []).filter((x) => x).map(String)));
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    try {
      const r = await wpGet('media', { include: chunk.join(','), per_page: 100, _fields: 'id,source_url,media_details' });
      if (Array.isArray(r.json)) {
        for (const m of r.json) if (m && m.id && m.source_url) map[String(m.id)] = hdCoverUrl(m);
      } else {
        await log('warn', `media 批量查询失败 status=${r.statusCode} len=${(r.body || '').length}`);
      }
    } catch (e) {
      await log('warn', `media 批量查询异常 ${e && e.message || e}`);
    }
  }
  return map;
}

// ---------- 列表 HTML 兜底 ----------
function parseListHtml(html) {
  const out = [];
  const re = /<article[^>]*data-post-id="(\d+)"[^>]*>([\s\S]*?)<\/article>/gi;
  let m;
  while ((m = re.exec(html))) {
    const id = m[1];
    const block = m[2];
    const hrefM = block.match(/<a[^>]*href="([^"]+)"/i);
    const titleM = block.match(/<a[^>]*title="([^"]*)"/i);
    const imgM = block.match(/<img[^>]*src="([^"]+)"/i);
    const durM = block.match(/class="duration"[^>]*>[\s\S]*?<\/i>\s*([^<]*)</i);
    const title = decodeHtml(titleM ? titleM[1] : '');
    if (!title && !hrefM) continue;
    out.push({
      id,
      link: hrefM ? hrefM[1] : '',
      title,
      pic: imgM ? imgM[1] : '',
      duration: durM ? decodeHtml(durM[1]) : '',
    });
  }
  return out;
}

async function fetchListHtml(url) {
  const r = await httpGet(url, { headers: { 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8' } });
  const items = parseListHtml(r.body || '');
  return { statusCode: r.statusCode, items, body: r.body || '' };
}

// ---------- 数据映射 ----------
function toVod(post, covers) {
  const title = decodeHtml((post.title && post.title.rendered) || '');
  const date = String(post.date || '');
  const pic = (covers && covers[String(post.featured_media)]) || post.pic || '';
  return {
    vod_id: String(post.id || post.slug || ''),
    vod_name: title,
    vod_pic: pic,
    vod_remarks: date ? date.slice(0, 10) : '',
    type_name: '91porn.asia',
    vod_year: date ? date.slice(0, 4) : '',
  };
}

function htmlCardToVod(card) {
  const slug = (card.link || '').split('/').filter(Boolean).pop() || '';
  return {
    vod_id: String(card.id || slug),
    vod_name: card.title || slug,
    vod_pic: card.pic || '',
    vod_remarks: card.duration || '',
    type_name: '91porn.asia',
  };
}

// 解析详情页：meta itemprop contentUrl / thumbnailUrl / description，h1 标题；iframe player-x.php?q=base64 兜底
function parseDetailHtml(html) {
  const res = { title: '', pic: '', video: '', desc: '' };
  const meta = (name) => {
    const re = new RegExp(`<meta[^>]*itemprop=["']${name}["'][^>]*>`, 'i');
    const tag = (html.match(re) || [])[0] || '';
    const c = tag.match(/content=["']([^"']*)["']/i);
    return c ? decodeHtml(c[1]) : '';
  };
  res.video = meta('contentUrl');
  res.pic = meta('thumbnailUrl');
  res.desc = meta('description');
  const h1 = html.match(/<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1) res.title = stripTags(h1[1]);
  if (!res.title) {
    const og = html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["']/i);
    if (og) res.title = decodeHtml(og[1]);
  }
  if (!res.video) {
    const q = html.match(/player-x\.php\?q=([A-Za-z0-9_\-=%]+)/i);
    if (q) {
      try {
        const raw = decodeURIComponent(q[1]).replace(/-/g, '+').replace(/_/g, '/');
        const txt = Buffer.from(raw, 'base64').toString('utf8');
        const src = txt.match(/src%3D%22([^%"]+)%22/i) || txt.match(/src="([^"]+)"/i);
        if (src) res.video = decodeURIComponent(src[1]);
      } catch (_) {}
    }
  }
  return res;
}

// ---------- 详情缓存 ----------
function cacheKey(id) { return `91a:detail:${id}`; }
async function readDetailCache(id) {
  if (!CACHE_TTL) return null;
  try {
    const v = await OmniBox.getCache(cacheKey(id));
    if (!v) return null;
    const obj = typeof v === 'string' ? JSON.parse(v) : v;
    return obj && typeof obj === 'object' ? obj : null;
  } catch (_) { return null; }
}
async function writeDetailCache(id, obj) {
  if (!CACHE_TTL) return;
  try { await OmniBox.setCache(cacheKey(id), JSON.stringify(obj), CACHE_TTL); } catch (_) {}
}

// 解析 vod_id：数字 → REST 取 post；slug → 直接用
async function resolvePost(vid) {
  const raw = String(vid || '').trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const r = await wpGet(`posts/${raw}`, { _fields: 'id,date,slug,link,title,featured_media,content' });
    if (r.json && r.json.id) return r.json;
    await log('warn', `REST posts/${raw} 失败 status=${r.statusCode} len=${(r.body || '').length}`);
    return null;
  }
  // slug 形式：用 slug 查 REST
  const r = await wpGet('posts', { slug: raw, _fields: 'id,date,slug,link,title,featured_media,content', per_page: 1 });
  if (Array.isArray(r.json) && r.json.length) return r.json[0];
  return null;
}

// ---------- 五个方法 ----------
async function home(params) {
  try {
    await log('info', `[home] 入口 v=${SCRIPT_VERSION} params=${JSON.stringify(params || {})}`);
    const { posts, totalPages } = await fetchPosts({ page: 1 });
    let list = [];
    if (posts.length) {
      const covers = await fetchCovers(posts.map((p) => p.featured_media));
      list = posts.map((p) => toVod(p, covers));
      await log('info', `[home] REST 返回 ${list.length} 条 totalPages=${totalPages}`);
    } else {
      const r = await fetchListHtml(`${BASE}/?filter=latest`);
      list = r.items.slice(0, PER_PAGE).map(htmlCardToVod);
      await log('warn', `[home] REST 空，HTML 兜底 status=${r.statusCode} 返回 ${list.length} 条`);
    }
    return { class: CLASSES.slice(), list, filters: {} };
  } catch (e) {
    await log('error', `[home] 失败 ${e && e.message || e}`);
    return { class: CLASSES.slice(), list: [], filters: {} };
  }
}

async function category(params) {
  const rawId = String((params && (params.categoryId || params.type_id || params.id || params.tid)) || '').trim();
  const page = pageOf(params);
  try {
    await log('info', `[category] 入口 id=${rawId} page=${page} params=${JSON.stringify(params || {})}`);
    const catId = /^\d+$/.test(rawId) ? rawId : '';
    const { posts, totalPages, invalidPage } = await fetchPosts({ page, categories: catId });
    let list = [];
    if (posts.length) {
      const covers = await fetchCovers(posts.map((p) => p.featured_media));
      list = posts.map((p) => toVod(p, covers));
    } else if (!invalidPage) {
      // REST 失败时回退 HTML 分类页
      const slugMap = {
        '1138': '国产-av', '1563': 'china-av', '367': '中国-zh', '1567': 'china-en',
      };
      const slug = slugMap[rawId] || rawId;
      const url = slug && rawId !== 'latest' ? `${BASE}/category/${encodeURIComponent(slug)}/page/${page}/` : `${BASE}/?filter=latest&page=${page}`;
      const r = await fetchListHtml(url);
      list = r.items.slice(0, PER_PAGE).map(htmlCardToVod);
      await log('warn', `[category] REST 空，HTML 兜底 url=${url} status=${r.statusCode} 返回 ${list.length} 条`);
    }
    const pagecount = totalPages || (invalidPage ? Math.max(1, page - 1) : 1);
    await log('info', `[category] 返回 id=${rawId} page=${page} list=${list.length} totalPages=${pagecount}`);
    return { page, pagecount, limit: PER_PAGE, list, total: pagecount * PER_PAGE };
  } catch (e) {
    await log('error', `[category] 失败 id=${rawId} ${e && e.message || e}`);
    return { page, pagecount: 1, limit: PER_PAGE, list: [] };
  }
}

async function search(params) {
  const kw = String((params && (params.keyword || params.wd || params.key || params.w)) || '').trim();
  const page = pageOf(params);
  try {
    await log('info', `[search] 入口 kw=${kw} page=${page}`);
    if (!kw) return { page: 1, pagecount: 1, list: [] };
    const { posts, totalPages, invalidPage } = await fetchPosts({ page, search: kw });
    let list = [];
    if (posts.length) {
      const covers = await fetchCovers(posts.map((p) => p.featured_media));
      list = posts.map((p) => toVod(p, covers));
    } else if (!invalidPage) {
      const r = await fetchListHtml(`${BASE}/?s=${encodeURIComponent(kw)}`);
      list = r.items.slice(0, PER_PAGE).map(htmlCardToVod);
      await log('warn', `[search] REST 空，HTML 兜底 status=${r.statusCode} 返回 ${list.length} 条`);
    }
    await log('info', `[search] "${kw}" 返回 ${list.length} 条 totalPages=${totalPages}`);
    return { page, pagecount: totalPages || 1, limit: PER_PAGE, list };
  } catch (e) {
    await log('error', `[search] 失败 kw=${kw} ${e && e.message || e}`);
    return { page, pagecount: 1, list: [] };
  }
}

async function detail(params) {
  const raw = typeof params === 'string'
    ? params
    : String((params && (params.videoId || params.video_id || params.vod_id || params.vodId || params.id || params.ids)) || '').trim();
  const vid = raw.split('#')[0].trim();
  try {
    await log('info', `[detail] 入口 vid=${vid}`);
    if (!vid) return { list: [] };

    const cached = await readDetailCache(vid);
    if (cached) {
      await log('info', `[detail] 命中缓存 vid=${vid}`);
      return cached;
    }

    const post = await resolvePost(vid);
    let title = '';
    let link = '';
    let pic = '';
    let date = '';
    if (post) {
      title = decodeHtml((post.title && post.title.rendered) || '');
      link = post.link || '';
      date = String(post.date || '');
      if (post.featured_media) {
        const covers = await fetchCovers([post.featured_media]);
        pic = covers[String(post.featured_media)] || '';
      }
    }
    // 详情页 HTML
    const pageUrl = link || `${BASE}/${encodeURIComponent(vid)}/`;
    const r = await httpGet(pageUrl, { headers: { 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8' } });
    const html = r.body || '';
    const parsed = parseDetailHtml(html);
    if (!title) title = parsed.title;
    if (!pic) pic = parsed.pic;
    const video = parsed.video;
    if (video) await log('info', `[detail] 取到直链 vid=${vid} url=${video.slice(0, 100)}`);
    else await log('warn', `[detail] 未取到播放地址 vid=${vid} status=${r.statusCode} len=${html.length}`);

    const vod = {
      vod_id: String((post && post.id) || vid),
      vod_name: title || `91porn ${vid}`,
      vod_pic: pic,
      vod_content: parsed.desc || '',
      vod_year: date ? date.slice(0, 4) : '',
      vod_remarks: date ? date.slice(0, 10) : '',
      type_name: '91porn.asia',
    };
    if (video) {
      vod.vod_play_sources = [{ name: '91porn.asia', episodes: [{ name: '正片', playId: video }] }];
      vod.vod_play_from = '91porn.asia';
      vod.vod_play_url = `正片$${video}`;
    } else {
      vod.vod_play_sources = [];
      vod.vod_play_from = '';
      vod.vod_play_url = '';
    }
    const out = { list: [vod], vod_play_sources: vod.vod_play_sources, vod_play_from: vod.vod_play_from, vod_play_url: vod.vod_play_url };
    await log('info', `[detail] 完成 vid=${vid} title=${String(vod.vod_name).slice(0, 40)} sources=${vod.vod_play_sources.length} pic=${vod.vod_pic ? '有' : '无'}`);
    await writeDetailCache(vid, out);
    return out;
  } catch (e) {
    await log('error', `[detail] 失败 vid=${vid} ${e && e.message || e}`);
    return { list: [] };
  }
}

async function play(params) {
  const raw = String((params && (params.playId || params.play_id || params.url || params.id || params.vodId)) || '').trim();
  try {
    await log('info', `[play] 入口 v=${SCRIPT_VERSION} playId=${raw.slice(0, 120)}`);
    let url = '';
    if (/^https?:\/\//i.test(raw)) {
      url = raw;
    } else if (/\.(mp4|m3u8)(\?|$)/i.test(raw)) {
      url = raw;
    } else if (raw) {
      // playId 是 post id / slug：重新解析详情页
      const vid = raw.split('#')[0];
      const d = await detail({ videoId: vid });
      const v0 = d && d.list && d.list[0];
      const ep = v0 && v0.vod_play_sources && v0.vod_play_sources[0] && v0.vod_play_sources[0].episodes && v0.vod_play_sources[0].episodes[0];
      if (ep && ep.playId) url = ep.playId;
    }
    if (!url) {
      await log('warn', `[play] 无法解析播放地址 playId=${raw.slice(0, 80)}`);
      return { url: '', urls: [], flag: '91pornasia', header: HEADER, parse: 0 };
    }
    const isM3u8 = /\.m3u8(\?|$)/i.test(url);
    await log('info', `[play] 输出 parse=0 url=${url.slice(0, 120)} type=${isM3u8 ? 'm3u8' : 'mp4'}`);
    return {
      url,
      urls: [{ name: '正片', url }],
      flag: '91pornasia',
      header: Object.assign({}, HEADER, { 'Origin': BASE }),
      parse: 0,
    };
  } catch (e) {
    await log('error', `[play] 失败 ${e && e.message || e}`);
    return { url: '', urls: [], flag: '91pornasia', header: HEADER, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
