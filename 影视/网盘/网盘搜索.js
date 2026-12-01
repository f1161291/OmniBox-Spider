// @name 网盘搜索
// @author 宝宝巴士
// @description 网盘搜索源（热剧搜索 rejusou.com + 肥猫追剧 mao.souldebug.com 双站点合并且自动轮换）：本地搜索(/s/) + 详情(/d/) + 全网搜(SSE+save_url解密) + 热榜多站聚合；网盘目录展开、刮削、getDriveVideoPlayInfo 取直链（多结构兼容+header透传+分享页兜底+热榜封面兜底+失效链接自动换源）
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/网盘/网盘搜索.js
// @dependencies axios
/**
 * ============ 网盘搜索（rejusou.com + mao.souldebug.com）OmniBox 网盘搜索源 ============
 * 两站是同一套程序的两个实例（rejusou.com=热剧搜索 / mao.souldebug.com=肥猫追剧），
 * 页面结构与接口完全一致，实测热榜重合 13~15/16，各有少量独有数据 → 合并后互补。
 *
 *  【站点轮换】RJS_SITES 用分号分隔多个站点；请求失败/非200 自动切下一个，
 *             成功的站点提到队首（记住可用站点），下次优先用它。
 *  【热榜聚合】home 与封面映射并发拉取所有站点的 ranking 合并去重（单站挂掉不影响）。
 *  【本地搜索】GET /s/{encodeURIComponent(关键词)}.html
 *      页内内联：const keyword = ref('词'); app.localResultCount = N;
 *                const list = JSON.parse('[{id,title,url,category:{name},times}...]');  // url 即网盘直链
 *  【分页】GET /s/{词}-{page}-{category_id}.html
 *  【详情】GET /d/{id}.html 内联 var item = JSON.parse('{...}');
 *  【全网搜】GET /api/other/web_search?title=&is_type=0  (SSE data: 行, [DONE] 结束)
 *            加密 url 需 POST /api/other/save_url  {url:encodeURIComponent(加密url),title} → data.url
 *  【热榜】GET /api/tool/ranking?channel=短剧|电视剧|电影|动漫|综艺
 *  【播放】网盘直链 feed OmniBox.getDriveVideoPlayInfo → parse:0
 */
const axios = require('axios');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[网盘搜索]';
const DEFAULT_SITES = 'https://rejusou.com;https://mao.souldebug.com';
const SITES = String(process.env.RJS_SITES || DEFAULT_SITES)
  .split(';').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
if (!SITES.length) SITES.push('https://rejusou.com');
const SITE_NAMES = { 'rejusou.com': '热剧搜索', 'mao.souldebug.com': '肥猫追剧' };
const UA = String(process.env.RJS_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.RJS_TIMEOUT || 15000) || 15000);
const PAGE_SIZE = 10;
const WEB_SEARCH_MAX = Number(process.env.RJS_WEB_MAX || 20);
const WEB_SEARCH_MS = Math.max(4000, Number(process.env.RJS_WEB_MS || 12000) || 12000);
const DECRYPT_CONCURRENCY = 4;
const CHANNELS = ['短剧', '电视剧', '电影', '动漫', '综艺'];
const DEFAULT_KEYWORD = '短剧';

/** 站点显示名 */
function siteName(base) {
  try { const h = new URL(base).hostname; return SITE_NAMES[h] || h; } catch (_) { return base; }
}
/** 轮换顺序：可用站点优先，其余按原序跟在后面 */
let preferred = 0;
function orderSites() {
  const n = SITES.length;
  return Array.from({ length: n }, (_, i) => SITES[(preferred + i) % n]);
}
function markPreferred(base) {
  const i = SITES.indexOf(base);
  if (i >= 0) preferred = i;
}
/** 带站点轮换的 POST */
async function reqPost(path, body) {
  let lastErr = null;
  for (const base of orderSites()) {
    try {
      const res = await axios.post(base + path, body, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'Referer': base + '/' },
      });
      if (res.status !== 200) { lastErr = new Error(`HTTP ${res.status} @ ${path}`); continue; }
      markPreferred(base);
      return { data: res.data, baseUrl: base };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error(`所有站点均失败 @ ${path}`);
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);


function log(level, msg) {
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
}
function text(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'object') return text(v.value || v.name || v.title || v.url || '');
  return String(v).trim();
}
function b64Encode(obj) {
  try { return Buffer.from(JSON.stringify(obj || {}), 'utf8').toString('base64'); }
  catch (_) { return ''; }
}
function b64Decode(str) {
  try { return JSON.parse(Buffer.from(String(str || ''), 'base64').toString('utf8')); }
  catch (_) { return {}; }
}

/* ---------------- 网盘类型识别 ---------------- */
function driveName(url) {
  const u = String(url || '');
  if (/pan\.quark\.cn/i.test(u)) return '夸克网盘';
  if (/pan\.baidu\.com/i.test(u)) return '百度网盘';
  if (/aliyundrive|alipan/i.test(u)) return '阿里云盘';
  if (/pan\.xunlei/i.test(u)) return '迅雷网盘';
  if (/drive\.uc\.cn/i.test(u)) return 'UC网盘';
  if (/115\.com/i.test(u)) return '115网盘';
  return '网盘';
}
function driveCode(url) {
  const u = String(url || '');
  if (/pan\.quark\.cn/i.test(u)) return 'quark';
  if (/pan\.baidu\.com/i.test(u)) return 'baidu';
  if (/aliyundrive|alipan/i.test(u)) return 'ali';
  if (/pan\.xunlei/i.test(u)) return 'xunlei';
  if (/drive\.uc\.cn/i.test(u)) return 'uc';
  return 'all';
}
const PAN_LINES = [
  { id: 'all', name: '全部网盘' },
  { id: 'quark', name: '夸克网盘' },
  { id: 'baidu', name: '百度网盘' },
  { id: 'ali', name: '阿里云盘' },
  { id: 'xunlei', name: '迅雷网盘' },
  { id: 'uc', name: 'UC网盘' },
];

/* ---------------- HTTP / 解析 ---------------- */
async function postJson(path, body) {
  const r = await reqPost(path, body);
  let d = r.data;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) {} }
  return d || {};
}
/** 多站点并发取 JSON：每个站点都试，合并 data 数组（单站失败不影响） */
async function getJsonAllSites(path, params) {
  const rs = await Promise.allSettled(SITES.map((base) => axios.get(base + path, {
    params, timeout: TIMEOUT, validateStatus: () => true,
    headers: {
      'User-Agent': UA, 'Accept': 'application/json,*/*',
      'Accept-Encoding': 'gzip, deflate, br', 'Referer': base + '/',
    },
  })));
  const out = [];
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i];
    if (r.status !== 'fulfilled' || !r.value || r.value.status !== 200) continue;
    let d = r.value.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { continue; } }
    if (d && Array.isArray(d.data)) out.push({ site: SITES[i], data: d.data });
  }
  return out;
}
/** 提取 JSON.parse('...') 内联数据 */
function parseInlineJson(html, varName) {
  if (!html) return null;
  const re = new RegExp('(?:const|var|let)\\s+' + varName + '\\s*=\\s*JSON\\.parse\\(\\s*\'([\\s\\S]*?)\'\\s*\\)');
  const m = html.match(re);
  if (!m) return null;
  let s = m[1].replace(/\\'/g, "'");
  try { return JSON.parse(s); } catch (_) { return null; }
}

/** 本地搜索页：多站点并发抓取 + 按 url 去重合并（单站失败不影响，总条数取各站最大） */
async function searchLocal(keyword, page, catId) {
  const kw = encodeURIComponent(keyword);
  const pg = Math.max(1, Number(page) || 1);
  const cid = (catId == null || catId === '' || catId === 'all') ? 0 : Number(catId) || 0;
  const path = pg <= 1
    ? `/s/${kw}.html`
    : `/s/${kw}-${pg}-${cid}.html`;
  const rs = await Promise.allSettled(SITES.map((base) => axios.get(base + path, {
    timeout: TIMEOUT, validateStatus: () => true,
    headers: {
      'User-Agent': UA, 'Accept': 'text/html,*/*',
      'Accept-Encoding': 'gzip, deflate, br', 'Referer': base + '/',
    },
  })));
  const seen = new Set();
  const merged = [];
  let total = 0;
  let okSites = 0;
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i];
    if (r.status !== 'fulfilled' || !r.value || r.value.status !== 200) {
      log('warn', `本地搜 ${siteName(SITES[i])} 失败: ${r.status === 'fulfilled' ? `HTTP ${r.value && r.value.status}` : (r.reason && r.reason.message)}`);
      continue;
    }
    okSites++;
    const html = typeof r.value.data === 'string' ? r.value.data : JSON.stringify(r.value.data || {});
    const arr = parseInlineJson(html, 'list');
    const cm = html.match(/app\.localResultCount\s*=\s*(\d+)/);
    const t = cm ? Number(cm[1]) : (Array.isArray(arr) ? arr.length : 0);
    if (t > total) total = t;
    for (const it of (Array.isArray(arr) ? arr : [])) {
      const key = text(it.url) || `${text(it.id)}|${text(it.title)}`;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(it);
    }
  }
  if (!okSites) throw new Error(`所有站点本地搜均失败 @ ${path}`);
  return { list: merged, total: total || merged.length };
}

/** 详情页内联 item（多站点依次尝试，先命中先用） */
async function detailById(id) {
  const path = `/d/${encodeURIComponent(id)}.html`;
  for (const base of orderSites()) {
    try {
      const res = await axios.get(base + path, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: {
          'User-Agent': UA, 'Accept': 'text/html,*/*',
          'Accept-Encoding': 'gzip, deflate, br', 'Referer': base + '/',
        },
      });
      if (!res || res.status !== 200) { log('warn', `详情 ${siteName(base)} HTTP ${res && res.status}`); continue; }
      const html = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || {});
      const v = parseInlineJson(html, 'item') || parseInlineJson(html, 'detail');
      if (v) { markPreferred(base); return v; }
    } catch (e) { log('warn', `详情 ${siteName(base)} 失败: ${e.message}`); }
  }
  return null;
}

/** 全网搜索 SSE：收集 {title,url,is_type,stoken}（多站点并发，合并结果） */
async function webSearchRaw(keyword) {
  const per = SITES.map((base) => new Promise((resolve) => {
    const out = [];
    let done = false;
    let buf = '';
    const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(out); } };
    const timer = setTimeout(finish, WEB_SEARCH_MS);
    (async () => {
      try {
        const res = await axios.get(`${base}/api/other/web_search`, {
          params: { title: keyword, is_type: 0 },
          responseType: 'stream', timeout: WEB_SEARCH_MS, validateStatus: () => true,
          headers: { 'User-Agent': UA, 'Accept': 'text/event-stream', 'Referer': base + '/' },
        });
        if (!res || res.status !== 200 || !res.data || typeof res.data.on !== 'function') { finish(); return; }
        res.data.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          let idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload.includes('[DONE]')) { finish(); return; }
            try { const j = JSON.parse(payload); if (j && j.title && j.url) out.push(j); } catch (_) {}
          }
        });
        res.data.on('end', finish);
        res.data.on('error', finish);
      } catch (_) { finish(); }
    })();
  }));
  const all = await Promise.allSettled(per);
  const merged = [];
  for (const r of all) if (r.status === 'fulfilled') merged.push(...r.value);
  return merged.slice(0, WEB_SEARCH_MAX);
}
/** 解密全网搜索加密 url（url 必须 encodeURIComponent） */
async function decryptWebUrl(item) {
  try {
    const r = await postJson('/api/other/save_url', {
      url: encodeURIComponent(item.url), title: text(item.title),
    });
    if (r && r.code === 200 && r.data && r.data.url) return text(r.data.url);
  } catch (_) {}
  return '';
}
async function webSearch(keyword) {
  const raw = await webSearchRaw(keyword);
  if (!raw.length) return [];
  const seen = new Set();
  const uniq = raw.filter((x) => {
    const key = text(x.url);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const results = new Array(uniq.length).fill(null);
  let idx = 0;
  const workers = Array.from({ length: Math.min(DECRYPT_CONCURRENCY, uniq.length) }, async () => {
    while (idx < uniq.length) {
      const i = idx++;
      const url = await decryptWebUrl(uniq[i]);
      results[i] = url ? {
        id: '', title: text(uniq[i].title), name: text(uniq[i].title),
        url, times: '', category: { name: '全网搜' },
      } : null;
    }
  });
  await Promise.all(workers);
  return results.filter(Boolean);
}

/** 热榜词条 → 卡片（多站点聚合，单站/单频道失败不影响其它） */
async function rankingCards() {
  const cards = [];
  const seen = new Set();
  const tasks = [];
  for (const ch of CHANNELS) for (const base of SITES) tasks.push({ ch, base });
  const rs = await Promise.allSettled(tasks.map(async ({ ch, base }) => {
    const res = await axios.get(base + '/api/tool/ranking', {
      params: { channel: ch }, timeout: TIMEOUT, validateStatus: () => true,
      headers: {
        'User-Agent': UA, 'Accept': 'application/json,*/*',
        'Accept-Encoding': 'gzip, deflate, br', 'Referer': base + '/',
      },
    });
    if (!res || res.status !== 200) throw new Error(`HTTP ${res && res.status} @ /api/tool/ranking`);
    let d = res.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) {} }
    return { ch, base, arr: (d && Array.isArray(d.data)) ? d.data : [] };
  }));
  const stat = {};
  for (let i = 0; i < rs.length; i++) {
    const { ch, base } = tasks[i];
    const r = rs[i];
    if (r.status !== 'fulfilled') { log('warn', `热榜 ${ch}@${siteName(base)} 失败: ${r.reason && r.reason.message}`); continue; }
    const arr = r.value.arr;
    stat[ch] = (stat[ch] || 0) + arr.length;
    for (const it of arr.slice(0, 16)) {
      const title = text(it.title);
      if (!title || seen.has(title)) continue;
      seen.add(title);
      cards.push({
        vod_id: b64Encode({ mode: 'kw', keyword: title }),
        vod_name: title,
        vod_pic: text(it.src),
        vod_remarks: `${ch} · 热度${text(it.hot_score) || text(it.ranking)}`,
      });
    }
  }
  log('info', `热榜聚合 ${SITES.length}站 ${Object.entries(stat).map(([k, v]) => `${k}${v}`).join(',')} 去重后${cards.length}条`);
  return cards;
}

/* ---------------- 封面兜底：热榜标题→封面 ----------------
 * 站点详情/搜索接口不返回封面（vod_pic 恒空），仅热榜接口 /api/tool/ranking 每条带 src 图。
 * 这里按标题从热榜补封面，仅对热榜收录的剧有效；未收录的资源源站无封面，只能留空。
 */
let _coverMapAt = 0;
let _coverMapPromise = null;
async function getCoverMap() {
  const now = Date.now();
  if (_coverMapPromise && now - _coverMapAt < 30 * 60 * 1000) return _coverMapPromise;
  _coverMapAt = now;
  _coverMapPromise = (async () => {
    const map = new Map();
    // 多站点 × 多频道并发，合并封面映射（单站失败不影响）
    const rs = await Promise.allSettled(CHANNELS.map((ch) => getJsonAllSites('/api/tool/ranking', { channel: ch })));
    for (const r of rs) {
      if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
      for (const site of r.value) {
        for (const it of (site.data || [])) {
          const t = text(it.title), src = text(it.src);
          if (t && src && !map.has(t)) map.set(t, src);
        }
      }
    }
    log('info', `封面映射构建 ${map.size}条（${SITES.length}站聚合）`);
    return map;
  })();
  return _coverMapPromise;
}
async function matchCover(title) {
  const t = text(title);
  if (!t) return '';
  try {
    const map = await getCoverMap();
    if (map.has(t)) return map.get(t);
    const core = t.replace(/[（(].*?[)）]/g, '').replace(/&.*$/, '').trim();
    if (core && map.has(core)) return map.get(core);
    for (const [k, v] of map) {
      if (k.length >= 2 && (t.includes(k) || (core && core.includes(k)))) return v;
    }
  } catch (_) {}
  return '';
}

/* ---------------- 结果转换 ---------------- */
function toVodItem(it) {
  const url = text(it.url);
  const title = text(it.title || it.name);
  if (!title) return null;
  return {
    vod_id: b64Encode({ mode: 'share', title, url, id: text(it.id), times: text(it.times) }),
    vod_name: title,
    vod_pic: text(it.vod_pic || it.pic || ''),
    vod_remarks: `${driveName(url)}${text(it.category && it.category.name) ? ' · ' + text(it.category.name) : ''}`,
  };
}
async function enrichCovers(list, limit) {
  for (const it of (list || []).slice(0, limit || 30)) {
    if (it && !/^https?:\/\//i.test(it.vod_pic)) {
      try { const c = await matchCover(it.vod_name); if (c) it.vod_pic = c; } catch (_) {}
    }
  }
}
function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    if (!it) continue;
    const meta = b64Decode(it.vod_id);
    const key = text(meta.url) || text(it.vod_name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

/* ---------------- 五方法 ---------------- */
async function home() {
  let list = [];
  try { list = (await rankingCards()).slice(0, 30); }
  catch (e) { log('error', `home 热榜: ${e.message}`); }
  return {
    class: PAN_LINES.map((p) => ({ type_id: p.id, type_name: p.name })),
    list,
  };
}

async function category(params) {
  const p = params || {};
  const cid = String(p.categoryId || p.type_id || 'all').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  const keyword = text(p.keyword || p.wd || DEFAULT_KEYWORD) || DEFAULT_KEYWORD;
  try {
    const r = await searchLocal(keyword, page, cid);
    let items = r.list.map(toVodItem);
    if (cid !== 'all' && cid !== '') {
      items = items.filter((it) => driveCode(b64Decode(it.vod_id).url) === cid || cid === 'all');
    }
    const list = dedupe(items).slice(0, PAGE_SIZE);
    try { await enrichCovers(list, PAGE_SIZE); } catch (_) {}
    log('info', `category ${cid} kw=${keyword} total=${r.total} list=${list.length}`);
    return {
      page, pagecount: r.total > page * PAGE_SIZE ? page + 1 : page,
      total: r.total, limit: list.length, list,
    };
  } catch (e) {
    log('error', `category ${cid} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const keyword = text(p.keyword || p.wd || '');
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (!keyword) return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const r = await searchLocal(keyword, page, 0);
    let list = dedupe(r.list.map(toVodItem));
    try { await enrichCovers(list, PAGE_SIZE); } catch (_) {}
    // 本地无结果 → 全网搜兜底（SSE + 解密）
    if (!list.length && page === 1) {
      log('info', `本地无结果，尝试全网搜 "${keyword}"`);
      try {
        const web = await webSearch(keyword);
        list = dedupe(web.map(toVodItem));
        log('info', `全网搜 "${keyword}" ${list.length}条`);
      } catch (e) { log('warn', `全网搜失败: ${e.message}`); }
    }
    log('info', `search "${keyword}" total=${r.total} list=${list.length}`);
    return {
      page, pagecount: r.total > page * PAGE_SIZE ? page + 1 : page,
      total: r.total || list.length, limit: list.length, list,
    };
  } catch (e) {
    log('error', `search "${keyword}" ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

function isVideoFile(name) {
  return /\.(mp4|mkv|avi|mov|rmvb|wmv|flv|ts|m3u8|webm|mpg|mpeg|rm|3gp|m4v)(?:\?|$)/i.test(text(name));
}
async function collectVideos(shareURL, files) {
  const out = [];
  const stack = [...(files || [])].map((f) => ({ f, d: 0 }));
  const seen = new Set();
  while (stack.length) {
    const { f, d } = stack.shift();
    if (!f) continue;
    const fid = text(f.fid || f.file_id || '');
    const name = text(f.file_name || f.name || f.fileName || '');
    const isDir = Number(f.is_dir ?? f.isDir ?? 0) === 1 || /folder|dir/i.test(text(f.type || ''));
    if (isDir && d < 6 && fid) {
      if (seen.has(fid)) continue;
      seen.add(fid);
      try {
        const sub = await OmniBox.getDriveFileList(shareURL, fid);
        for (const c of ((sub && sub.files) || [])) stack.push({ f: c, d: d + 1 });
      } catch (_) {}
    } else if (isVideoFile(name)) {
      const vKey = fid || name;
      if (seen.has(vKey)) continue;
      seen.add(vKey);
      out.push({ fid, name, size: f.size || 0 });
    }
  }
  return out;
}

/** 展开失效时，按标题从全网搜找一条能成功展开的替代分享 */
async function findUsableShare(title, excludeUrl) {
  const kw = text(title).replace(/[（(].*?[)）]/g, '').replace(/&.*$/, '').trim() || text(title);
  if (!kw) return null;
  let cands = [];
  try { cands = await webSearch(kw); } catch (_) { return null; }
  for (const c of cands.slice(0, 8)) {
    const u = text(c.url);
    if (!u || u === excludeUrl) continue;
    try {
      const root = await OmniBox.getDriveFileList(u, '0');
      const vids = await collectVideos(u, (root && root.files) || []);
      if (vids.length) {
        log('info', `替代分享命中 "${kw}" ${u.slice(0, 45)} 视频=${vids.length}`);
        return { url: u, files: vids, drive: driveName(u) };
      }
    } catch (_) {}
  }
  log('warn', `未找到可用的替代分享 "${kw}"`);
  return null;
}

/** 单个网盘 share → VOD 详情对象 */
async function shareToVod(meta, title) {
  let shareURL = text(meta.url);
  if (!shareURL) return null;
  let drive = driveName(shareURL);
  let videoFiles = [];
  let expandErr = '';
  try {
    const root = await OmniBox.getDriveFileList(shareURL, '0');
    videoFiles = await collectVideos(shareURL, (root && root.files) || []);
  } catch (e) { expandErr = e.message; log('warn', `目录展开失败 ${drive}(${shareURL.slice(0, 40)}): ${e.message}`); }
  if (!videoFiles.length) {
    // 展开不出文件（链接失效/封禁/需提取码），明确记录，避免误以为有可播资源
    log('warn', `shareToVod 无可展开视频 ${drive} ${shareURL.slice(0, 50)} 原因=${expandErr || '根目录无视频文件(链接可能已失效/封禁/需提取码)'}`);
    // 自动改用全网搜找到的可用替代分享，避免用户点进去什么都播不了
    const alt = await findUsableShare(title, shareURL);
    if (alt) {
      shareURL = alt.url; drive = alt.drive; videoFiles = alt.files;
      meta = Object.assign({}, meta, { url: alt.url, altFrom: text(meta.url) });
    }
  }

  let scrapeData = null;
  const mappingMap = new Map();
  if (videoFiles.length) {
    try {
      const rid = `${shareURL}|${title}`;
      const candidates = videoFiles.map((f) => ({
        fid: `${shareURL}|${f.fid}`, file_id: `${shareURL}|${f.fid}`, file_name: f.name, name: f.name, format_type: 'video',
      }));
      await OmniBox.processScraping(rid, title, title, candidates);
      const md = await OmniBox.getScrapeMetadata(rid);
      scrapeData = (md && md.scrapeData) || null;
      for (const m of ((md && md.videoMappings) || [])) if (m && m.fileId) mappingMap.set(String(m.fileId), m);
    } catch (_) {}
  }
  const pick = (k) => { const v = scrapeData && (scrapeData[k] || scrapeData[k.replace(/^vod_/, '')]); return v ? text(v) : ''; };

  const episodes = (videoFiles.length ? videoFiles : [{ fid: '0', name: title }]).map((f) => {
    const mk = `${shareURL}|${f.fid}`;
    const mp = mappingMap.get(mk);
    return {
      name: (mp && (mp.episodeName || mp.name)) ? text(mp.episodeName || mp.name) : f.name,
      playId: b64Encode({ mode: 'play', shareURL, fid: f.fid, name: f.name, title }),
    };
  });
  const sources = [{ name: drive, episodes }];
  const playFrom = sources.map((s) => s.name).join('$$$');
  const playUrl = sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$');
  return {
    vod_id: b64Encode(meta),
    vod_name: pick('vod_name') || title,
    vod_pic: pick('vod_pic') || text(meta.vod_pic),
    vod_content: pick('vod_content') || text(meta.vod_content),
    vod_actor: pick('vod_actor') || '',
    vod_director: pick('vod_director') || '',
    vod_year: pick('vod_year') || '',
    vod_remarks: videoFiles.length
      ? `${drive} | ${videoFiles.length}个文件`
      : `${drive} | 链接已失效或受限`,
    vod_play_from: playFrom,
    vod_play_url: playUrl,
    vod_play_sources: sources,
  };
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const vodId = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!vodId) return { list: [] };
  try {
    const meta = b64Decode(vodId);
    // 热榜词条 → 搜索结果作为分集列表
    if (meta.mode === 'kw') {
      const kw = text(meta.keyword);
      const r = await searchLocal(kw, 1, 0);
      let items = r.list.map(toVodItem);
      if (!items.length) { const web = await webSearch(kw); items = web.map(toVodItem); }
      const episodes = dedupe(items).slice(0, 30).map((it) => {
        const m = b64Decode(it.vod_id);
        return { name: text(m.title), playId: b64Encode({ mode: 'playauto', shareURL: text(m.url), title: text(m.title) }) };
      });
      const sources = [{ name: '本地搜', episodes }];
      log('info', `detail kw="${kw}" 结果=${episodes.length}`);
      return {
        list: [{
          vod_id: vodId, vod_name: kw, vod_pic: '', vod_remarks: `${episodes.length}个资源`,
          vod_play_from: '本地搜',
          vod_play_url: episodes.map((e) => `${e.name}$${e.playId}`).join('#'),
          vod_play_sources: sources,
        }],
      };
    }
    // 网盘 share：优先详情接口补充字段
    let full = meta;
    if (meta.id) {
      try {
        const item = await detailById(meta.id);
        if (item && item.url) full = Object.assign({}, meta, item);
      } catch (_) {}
    }
    const vod = await shareToVod(full, text(full.title) || '网盘资源');
    if (vod && !/^https?:\/\//i.test(vod.vod_pic)) {
      const cov = await matchCover(vod.vod_name || text(full.title));
      if (cov) vod.vod_pic = cov;
    }
    log('info', `detail ${text(full.title)} url=${text(full.url).slice(0, 50)} pic=${vod && vod.vod_pic ? '有' : '无'} files=${vod ? (vod.vod_remarks || '') : '空'}`);
    return { list: vod ? [vod] : [] };
  } catch (e) {
    log('error', `detail ${vodId.slice(0, 30)} ${e.message}`);
    return { list: [] };
  }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const playId = String(p.playId || p.url || '').trim();
  if (!playId) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    const meta = b64Decode(playId);
    let shareURL = text(meta.shareURL || meta.url);
    let fid = text(meta.fid || '0');
    if (!shareURL) throw new Error('缺少分享链接');
    // playauto：目录展开取第一个视频
    if (meta.mode === 'playauto') {
      try {
        const root = await OmniBox.getDriveFileList(shareURL, '0');
        const videos = await collectVideos(shareURL, (root && root.files) || []);
        if (videos.length) fid = videos[0].fid;
      } catch (_) {}
    }
    const info = (await OmniBox.getDriveVideoPlayInfo(shareURL, fid, '')) || {};
    const urls = [];
    const pushOne = (u) => {
      if (!u) return;
      if (typeof u === 'string' && u) urls.push({ name: text(meta.name || meta.title) || '播放', url: text(u) });
      else if (typeof u === 'object' && u.url) urls.push({ name: text(u.name || text(meta.name || meta.title) || '播放'), url: text(u.url) });
    };
    // 宿主 getDriveVideoPlayInfo 的 url 字段可能是 string / {name,url} / 数组，urls 也可能是数组，全部兼容
    if (Array.isArray(info.url)) info.url.forEach(pushOne);
    else if (info.url) pushOne(info.url);
    if (Array.isArray(info.urls)) info.urls.forEach(pushOne);
    else if (info.urls) pushOne(info.urls);
    log('info', `play ${text(meta.name || meta.title)} share=${shareURL.slice(0, 40)} fid=${fid} urlType=${typeof info.url} urls=${urls.length}`);
    // 透传 SDK 返回的 header（夸克/UC 签名直链常依赖 SDK 给的 ua/cookie），缺省补 UA
    const header = Object.assign({}, (info.header && typeof info.header === 'object') ? info.header : {}, { 'User-Agent': UA });
    if (!urls.length) {
      // 兜底：绝不让宿主报「获取不到播放地址」，至少把网盘分享页交给端上打开
      log('warn', `play 未拿到网盘直链，兜底返回分享页 ${shareURL.slice(0, 50)}`);
      return { urls: [{ name: '打开网盘', url: shareURL }], flag: 'default', header, parse: 0, danmaku: '' };
    }
    return { urls, flag: 'default', header, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${playId.slice(0, 30)} ${e.message}`);
    let fallback = '';
    try { const m = b64Decode(playId); fallback = text(m.shareURL || m.url); } catch (_) {}
    return { urls: fallback ? [{ name: '打开网盘', url: fallback }] : [], flag: 'default', header: {}, parse: 0, danmaku: '' };
  }
}
