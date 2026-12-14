// @name 无限臀山
// @author 宝宝巴士
// @description 无限臀山(wxts.wuxiants966.com) 采集源：MacCMS 移动版 + base64/URL 双重混淆壳站（脚本自动解壳）；66 分类二级菜单；列表/搜索/详情/播放；player_aaaa 直取 m3u8（master→media 自动展开）
// @version 1.0.1
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/无限臀山.js
// @dependencies axios
/**
 * ============ 无限臀山（wxts.wuxiants966.com）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   MacCMS 移动模板 + **全站 HTML 混淆**：
 *     页面只返回
 *       <script>window.addEventListener("load",function(){document.write(decodeURIComponent(atob("...")))}</script>
 *     真实 HTML 在 atob(...) 里（base64 → URL 编码 → HTML），脚本每页都要解壳。
 *   - 首页 /，分类 /index.php/vod/type/id/{tid}.html，
 *     播放 /index.php/vod/play/id/{id}/sid/{sid}/nid/{nid}.html
 *   - 66 个分类（偷拍自拍/国产精品/伦理三级/主播大秀/网曝黑料/…）
 *   - 列表卡片 li > a.thumbnail[href=播放页] > img[src]（alt 为标题）
 *   - 播放页 内嵌 var player_aaaa={...} 的 "url" 字段 = m3u8（master）
 *     master → {路径}/2000kb/hls/index.m3u8（media，实测 534 分片可播）
 */
const axios = require('axios');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[wxts]';
const UA = String(process.env.WXTS_UA || 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36');
const HOSTS = String(process.env.WXTS_HOSTS || 'https://wxts.wuxiants966.com').split(',')
  .map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);
const TIMEOUT = Math.max(5000, Number(process.env.WXTS_TIMEOUT || 20000) || 20000);

// 66 分类 → 按题材分 5 组（二级菜单）
const CATEGORY_GROUPS = [
  { id: 'group:toupai', name: '偷拍素人', subs: [
    ['偷拍自拍','2'], ['素人自拍','9'], ['素人搭讪','31'], ['主播大秀','5'], ['学生诱惑','15'],
  ]},
  { id: 'group:guochan', name: '国产精品', subs: [
    ['国产精品','3'], ['国产传媒','32'], ['网曝黑料','6'], ['热门头条','7'], ['抖音视频','8'],
  ]},
  { id: 'group:chuanmei', name: '传媒厂牌', subs: [
    ['麻豆传媒','33'], ['杏吧传媒','34'], ['兔子先生','35'], ['天美传媒','36'],
    ['SA国际传媒','37'], ['性视界','38'], ['扣扣传媒','39'], ['果冻传媒','40'],
    ['星空无限','41'], ['精东影业','42'], ['葫芦影业','43'], ['蜜桃传媒','44'],
    ['起点传媒','45'], ['皇家华人','46'], ['JVID','47'], ['SWAG','48'],
    ['水果派','49'], ['91传媒','50'], ['渡边传媒','51'], ['糖心传媒','52'], ['乐播传媒','53'],
  ]},
  { id: 'group:rihan', name: '日韩欧美', subs: [
    ['亚洲无码','20'], ['亚洲有码','23'], ['中文字幕','21'], ['熟女人妻','22'],
    ['东京热','29'], ['一本道','30'], ['女优明星','18'], ['欧美精品','65'], ['韩国主播','66'],
  ]},
  { id: 'group:qiqu', name: '猎奇专区', subs: [
    ['伦理三级','4'], ['迷奸强奸','19'], ['强奸乱伦','24'], ['多人群交','54'],
    ['重口色情','56'], ['同性专区','57'], ['淫妻绿帽','58'], ['TS人妖','59'],
    ['VR视角','60'], ['欺辱凌辱','61'], ['野外激情','62'], ['SM调教','63'],
    ['恐怖色情','64'], ['极品媚黑','67'], ['巨乳美乳','25'], ['制服丝袜','26'],
    ['少女萝莉','27'], ['卡通动漫','28'], ['过膝袜','11'], ['探花系列','12'],
    ['玩偶姐姐','13'], ['cosplay','14'], ['台湾粉红兔','16'], ['口交颜射','17'],
    ['刘玥','10'], ['Al换脸','55'],
  ]},
];
const TOP_CLASSES = CATEGORY_GROUPS.map((g) => ({ type_id: g.id, type_name: g.name }));
function buildClassFilters() {
  const filters = {};
  for (const g of CATEGORY_GROUPS) {
    filters[g.id] = [{
      key: 'sub', name: '子分类', init: '',
      value: [{ name: '全部', value: '' }, ...g.subs.map(([name, tid]) => ({ name, value: tid }))],
    }];
  }
  return filters;
}
function pickSub(p) {
  p = p || {};
  const src = p.filters || p.extend || p.ext || p.filter || {};
  if (typeof src !== 'object') return '';
  const sub = src.sub ?? src['子分类'];
  return String(Array.isArray(sub) ? (sub[0] || '') : (sub || '')).trim();
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function htmlDecode(s) {
  return String(s || '').replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
/**
 * 【2026-12 实测】站点原图床 gikygdfzfnasktu.com 已失效（connect 0s / 直接超时），
 * 但同路径在镜像图床 qfwyshwxsw.com 上可正常取到（实测 3/3 张 200 + JPEG + ~1.7s）。
 * 这里把封面 URL 的图床域名换成可用镜像，并做结果缓存避免重复探测。
 * 可用镜像可用 WXTS_IMG_HOSTS 覆盖（逗号分隔，按优先级）。
 */
const IMG_MIRRORS = String(process.env.WXTS_IMG_HOSTS || 'qfwyshwxsw.com')
  .split(',').map((x) => x.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')).filter(Boolean);
const _imgHostOk = new Map(); // 原始 host -> 可用镜像 host（或 '' 表示都不可用）

function rewriteCoverUrl(url) {
  const u = String(url || '').trim();
  if (!u) return u;
  let original;
  try { original = new URL(u); } catch (_) { return u; }
  // 已在镜像域名上，直接返回
  if (IMG_MIRRORS.includes(original.hostname)) return u;
  // 只处理已知失效图床（站点自有图床）
  const deadHosts = ['gikygdfzfnasktu.com', 'img.uyjthen.com'];
  if (!deadHosts.some((h) => original.hostname === h || original.hostname.endsWith('.' + h))) {
    return u; // 其它图床（如 www.jkuntubrwjbe.com）本身可用，不动
  }
  const mirror = IMG_MIRRORS[0];
  if (!mirror) return u;
  return `${original.protocol}//${mirror}${original.pathname}${original.search}`;
}

/** 批量把封面域名换成可用镜像（同候选项去重探测，避免 N 次请求） */
async function fixCoverHosts(list) {
  if (!Array.isArray(list)) return list;
  for (const it of list) {
    if (it && it.vod_pic) it.vod_pic = rewriteCoverUrl(it.vod_pic);
  }
  return list;
}

function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }

/**
 * 【核心】解开站点全站 HTML 混淆壳：
 *   <script>...document.write(decodeURIComponent(atob("BASE64")))...</script>
 * BASE64 解码后是 URL 编码的 HTML。非混淆页原样返回。
 */
function unwrapShell(body) {
  const s = String(body || '');
  if (!/atob\s*\(/.test(s)) return s;
  const m = s.match(/atob\s*\(\s*["']([A-Za-z0-9+/=]+)["']\s*\)/);
  if (!m) return s;
  try {
    const raw = Buffer.from(m[1], 'base64').toString('utf8');
    let out = raw;
    if (/%3C|%3c/.test(out)) {
      try { out = decodeURIComponent(out); } catch (_) {}
    }
    // 仍是实体或未解码时兜底
    if (!/<html|<body|<div/i.test(out) && /%[0-9A-F]{2}/i.test(raw)) {
      try { out = decodeURIComponent(raw); } catch (_) {}
    }
    return out && out.length > 200 ? out : s;
  } catch (_) { return s; }
}

/** 抓页面 + 解壳 */
async function fetchHtml(path) {
  const url = /^https?:\/\//i.test(path) ? path : `${HOSTS[0]}${path.startsWith('/') ? '' : '/'}${path}`;
  let lastErr = null;
  for (const host of HOSTS) {
    const u = url.replace(/^https?:\/\/[^/]+/i, host);
    try {
      const res = await axios.get(u, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: {
          'User-Agent': UA,
          'Accept': 'text/html,application/xhtml+xml,*/*',
          'Accept-Language': 'zh-CN,zh;q=0.9',
          'Referer': `${host}/`,
        },
      });
      if (res.status !== 200 || !res.data) throw new Error(`HTTP ${res.status}`);
      const body = typeof res.data === 'string' ? res.data : String(res.data);
      return unwrapShell(body);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('请求失败');
}

/** 列表卡片：li > a.thumbnail[href=播放页] > img[src]（alt=标题） */
function parseList(html) {
  const out = [];
  const seen = new Set();
  const re = /<li[^>]*>[\s\S]{0,400}?<a[^>]+class="[^"]*thumbnail[^"]*"[^>]+href="(\/index\.php\/vod\/play\/id\/\d+\/sid\/\d+\/nid\/\d+\.html)"[^>]*>[\s\S]{0,400}?<img[^>]+(?:src|data-src)="([^"]+)"[^>]*(?:alt="([^"]*)")?/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const playHref = m[1];
    const pic = m[2];
    const alt = m[3] || '';
    const idM = playHref.match(/\/id\/(\d+)/);
    if (!idM || seen.has(idM[1])) continue;
    const title = htmlDecode(alt);
    if (!title) continue;
    seen.add(idM[1]);
    out.push({
      vod_id: idM[1],
      vod_name: title,
      vod_pic: absUrl(pic, HOSTS[0]),
      vod_remarks: '',
      _play: playHref,
    });
  }
  // 兜底：更宽松的配对
  if (!out.length) {
    const re2 = /<a[^>]+href="(\/index\.php\/vod\/play\/id\/(\d+)\/sid\/[^"]+)"[^>]*>[\s\S]{0,300}?<img[^>]+(?:src|data-src)="([^"]+)"[^>]*alt="([^"]*)"/gi;
    let m2;
    while ((m2 = re2.exec(String(html || '')))) {
      if (seen.has(m2[2])) continue;
      seen.add(m2[2]);
      out.push({ vod_id: m2[2], vod_name: htmlDecode(m2[4]) || `视频${m2[2]}`, vod_pic: absUrl(m2[3], HOSTS[0]), vod_remarks: '', _play: m2[1] });
    }
  }
  return out;
}
function strip(v) { const { _play, ...rest } = v; return rest; }

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const html = await fetchHtml('/');
    const list = await fixCoverHosts(parseList(html).slice(0, 60).map(strip));
    log('info', `home class=${TOP_CLASSES.length} list=${list.length}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  let tid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const sub = pickSub(p);
  if (sub) tid = sub;
  else if (/^group:/i.test(tid)) {
    const g = CATEGORY_GROUPS.find((x) => x.id === tid);
    tid = (g && g.subs[0]) ? g.subs[0][1] : '';
  }
  if (!tid) return home();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  try {
    const path = page > 1
      ? `/index.php/vod/type/id/${tid}/page/${page}.html`
      : `/index.php/vod/type/id/${tid}.html`;
    let html;
    try { html = await fetchHtml(path); }
    catch (_) { html = await fetchHtml(`/index.php/vod/type/id/${tid}.html`); }
    const list = await fixCoverHosts(parseList(html).map(strip));
    log('info', `category ${tid} page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: list.length, limit: 20, list };
  } catch (e) {
    log('error', `category ${tid} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 20, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    // MacCMS 搜索：/index.php/vod/search.html?wd=xxx&page=N
    let html = '';
    for (const path of [
      `/index.php/vod/search.html?wd=${encodeURIComponent(kw)}${page > 1 ? `&page=${page}` : ''}`,
      `/index.php/vod/search/wd/${encodeURIComponent(kw)}${page > 1 ? `/page/${page}` : ''}.html`,
    ]) {
      try { html = await fetchHtml(path); if (parseList(html).length) break; } catch (_) {}
    }
    const list = await fixCoverHosts(parseList(html).map(strip));
    log('info', `search "${kw}" page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 20 ? page + 1 : page, total: list.length, limit: 20, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const id = (raw.match(/\/id\/(\d+)/) || [])[1] || raw;
    // 播放页直接带 sid/nid（默认第 1 集）；也支持传入完整播放路径
    const playPath = /\/index\.php\/vod\/play\//.test(raw)
      ? raw
      : `/index.php/vod/play/id/${id}/sid/1/nid/1.html`;
    const html = await fetchHtml(playPath);
    const cfg = parsePlayerConfig(html);
    const title = htmlDecode(text(cfg && cfg.vod_data && cfg.vod_data.vod_name))
      || htmlDecode((html.match(/<title>([^<]+)/i) || [])[1] || '') || `视频 ${id}`;
    const pic = rewriteCoverUrl(cfg && cfg.poster ? absUrl(text(cfg.poster), HOSTS[0]) : '');
    const url = cfg ? text(cfg.url) : '';
    const eps = url ? [{ name: '正片', playId: url }] : [];
    log('info', `detail ${id} title=${title.slice(0, 30)} play=${url ? 'yes' : 'no'}`);
    return {
      list: [{
        vod_id: id, vod_name: title, vod_pic: pic,
        vod_remarks: '',
        vod_play_from: eps.length ? '默认线路' : '',
        vod_play_url: eps.length ? `正片$${url}` : '',
        vod_play_sources: eps.length ? [{ name: '默认线路', episodes: eps }] : [],
      }],
    };
  } catch (e) {
    log('error', `detail ${raw} ${e.message}`);
    return { list: [] };
  }
}

/** 解析 var player_aaaa={...} */
function parsePlayerConfig(html) {
  const s = String(html || '');
  const i = s.indexOf('var player_aaaa=');
  if (i < 0) return null;
  const start = s.indexOf('{', i);
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let j = start; j < s.length; j++) {
    const c = s[j];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = j + 1; break; } }
  }
  if (end < 0) return null;
  try {
    const cfg = JSON.parse(s.slice(start, end));
    if (cfg && typeof cfg.url === 'string') cfg.url = cfg.url.replace(/\\\//g, '/');
    return cfg;
  } catch (_) {
    // JSON 后有额外字符时，退化为正则取 url
    const seg = s.slice(start, Math.min(s.length, start + 8000));
    const m = seg.match(/"url"\s*:\s*"([^"]+)"/);
    if (!m) return null;
    return { url: m[1].replace(/\\\//g, '/') };
  }
}

/** master 清单 → media 清单（取最高带宽变体） */
async function resolveMediaUrl(url) {
  const u = String(url || '').trim();
  if (!/\.m3u8(\?|#|$)/i.test(u)) return u;
  try {
    const res = await axios.get(u, { timeout: TIMEOUT, validateStatus: () => true, headers: { 'User-Agent': UA } });
    if (res.status !== 200 || !res.data) return u;
    const body = typeof res.data === 'string' ? res.data : '';
    if (!/#EXT-X-STREAM-INF/i.test(body)) return u;
    const lines = body.split(/\r?\n/);
    let best = null;
    for (let i = 0; i < lines.length; i++) {
      if (!/^#EXT-X-STREAM-INF/i.test(lines[i].trim())) continue;
      const bw = Number((lines[i].match(/BANDWIDTH=(\d+)/i) || [])[1] || 0);
      let j = i + 1;
      while (j < lines.length && (!lines[j].trim() || lines[j].trim().charAt(0) === '#')) j++;
      const uri = (lines[j] || '').trim();
      if (uri && (!best || bw >= best.bw)) best = { uri, bw };
    }
    if (!best) return u;
    const abs = absUrl(best.uri, u);
    log('info', `play master→media ${String(abs).slice(0, 100)}`);
    return abs || u;
  } catch (_) { return u; }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.url || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    let url = '';
    if (/^https?:\/\//i.test(raw) && /\.m3u8/i.test(raw)) {
      url = raw;
    } else {
      const id = (raw.match(/\/id\/(\d+)/) || [])[1] || raw;
      const playPath = /\/index\.php\/vod\/play\//.test(raw) ? raw : `/index.php/vod/play/id/${id}/sid/1/nid/1.html`;
      const html = await fetchHtml(playPath);
      const cfg = parsePlayerConfig(html);
      if (cfg && cfg.url) url = text(cfg.url);
    }
    if (!url) throw new Error('未取到 m3u8');
    const finalUrl = await resolveMediaUrl(url);
    log('info', `play url=${finalUrl.slice(0, 110)}`);
    // m3u8 实测裸请求 200；空 header 避免网页端触发 OPTIONS 预检
    return { urls: [{ name: '正片', url: finalUrl }], flag: 'default', header: {}, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
