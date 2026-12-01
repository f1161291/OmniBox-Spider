// @name 肥猫追剧
// @author 宝宝巴士
// @description 肥猫追剧(mao.souldebug.com) 网盘搜索源：本地搜索(/s/) + 详情(/d/) + 全网搜(SSE+save_url解密) + 热榜；网盘目录展开、刮削、getDriveVideoPlayInfo 取直链（多结构兼容+header透传+分享页兜底）
// @version 1.0.1
// @downloadURL https://gh-proxy.org/https://github.com/Silent1566/OmniBox-Spider/raw/refs/heads/main/影视/网盘/肥猫追剧.js
// @dependencies axios
/**
 * ============ 肥猫追剧（mao.souldebug.com）OmniBox 网盘搜索源 ============
 * 站点为 Vue + 服务端渲染静态页，两站同程序（rejusou.com=热剧搜索 / mao.souldebug.com=肥猫追剧）。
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

const PREFIX = '[肥猫追剧]';
const DEFAULT_BASE = 'https://mao.souldebug.com';
const BASE = String(process.env.FCM_BASE || DEFAULT_BASE).replace(/\/+$/, '');
const UA = String(process.env.FCM_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REFERER = BASE + '/';
const TIMEOUT = Math.max(5000, Number(process.env.FCM_TIMEOUT || 15000) || 15000);
const PAGE_SIZE = 10;
const WEB_SEARCH_MAX = Number(process.env.FCM_WEB_MAX || 20);
const WEB_SEARCH_MS = Math.max(4000, Number(process.env.FCM_WEB_MS || 12000) || 12000);
const DECRYPT_CONCURRENCY = 4;
const CHANNELS = ['短剧', '电视剧', '电影', '动漫', '综艺'];
const DEFAULT_KEYWORD = '短剧';

const http = axios.create({
  timeout: TIMEOUT,
  headers: { 'User-Agent': UA, 'Accept': 'text/html,application/json,*/*', 'Accept-Encoding': 'gzip, deflate, br', 'Referer': REFERER },
  validateStatus: () => true,
});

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
async function getHtml(path, params) {
  const res = await http.get(BASE + path, { params });
  if (res.status !== 200) throw new Error(`HTTP ${res.status} @ ${path}`);
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data || {});
}
async function getJson(path, params) {
  const res = await http.get(BASE + path, { params });
  if (res.status !== 200) throw new Error(`HTTP ${res.status} @ ${path}`);
  let d = res.data;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) {} }
  return d || {};
}
async function postJson(path, body) {
  const res = await http.post(BASE + path, body, {
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'Referer': REFERER },
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status} @ ${path}`);
  let d = res.data;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) {} }
  return d || {};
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

/** 本地搜索页：返回 {list, total} */
async function searchLocal(keyword, page, catId) {
  const kw = encodeURIComponent(keyword);
  const pg = Math.max(1, Number(page) || 1);
  const cid = (catId == null || catId === '' || catId === 'all') ? 0 : Number(catId) || 0;
  const path = pg <= 1
    ? `/s/${kw}.html`
    : `/s/${kw}-${pg}-${cid}.html`;
  const html = await getHtml(path);
  const list = parseInlineJson(html, 'list');
  const cm = html.match(/app\.localResultCount\s*=\s*(\d+)/);
  const total = cm ? Number(cm[1]) : (Array.isArray(list) ? list.length : 0);
  return { list: Array.isArray(list) ? list : [], total: total || 0 };
}

/** 详情页内联 item */
async function detailById(id) {
  const html = await getHtml(`/d/${encodeURIComponent(id)}.html`);
  return parseInlineJson(html, 'item') || parseInlineJson(html, 'detail') || null;
}

/** 全网搜索 SSE：收集 {title,url,is_type,stoken} */
async function webSearchRaw(keyword) {
  return new Promise((resolve) => {
    const out = [];
    let done = false;
    let buf = '';
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(out.slice(0, WEB_SEARCH_MAX));
    };
    const timer = setTimeout(finish, WEB_SEARCH_MS);
    (async () => {
      try {
        const res = await axios.get(`${BASE}/api/other/web_search`, {
          params: { title: keyword, is_type: 0 },
          responseType: 'stream', timeout: WEB_SEARCH_MS,
          headers: { 'User-Agent': UA, 'Accept': 'text/event-stream', 'Referer': REFERER },
        });
        res.data.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          let idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload.includes('[DONE]')) { finish(); return; }
            try {
              const j = JSON.parse(payload);
              if (j && j.title && j.url) out.push(j);
            } catch (_) {}
          }
          if (out.length >= WEB_SEARCH_MAX) finish();
        });
        res.data.on('end', finish);
        res.data.on('error', finish);
      } catch (_) { finish(); }
    })();
  });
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

/** 热榜词条 → 卡片 */
async function rankingCards() {
  const cards = [];
  const seen = new Set();
  for (const ch of CHANNELS) {
    try {
      const r = await getJson('/api/tool/ranking', { channel: ch });
      const arr = (r && Array.isArray(r.data)) ? r.data : [];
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
      log('info', `热榜 ${ch} ${arr.length}条`);
    } catch (e) { log('warn', `热榜 ${ch} 失败: ${e.message}`); }
  }
  return cards;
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

/** 单个网盘 share → VOD 详情对象 */
async function shareToVod(meta, title) {
  const shareURL = text(meta.url);
  if (!shareURL) return null;
  const drive = driveName(shareURL);
  let videoFiles = [];
  try {
    const root = await OmniBox.getDriveFileList(shareURL, '0');
    videoFiles = await collectVideos(shareURL, (root && root.files) || []);
  } catch (e) { log('warn', `目录展开失败: ${e.message}`); }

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
    vod_remarks: `${drive} | ${videoFiles.length || 1}个文件`,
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
    log('info', `detail ${text(full.title)} url=${text(full.url).slice(0, 50)}`);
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
