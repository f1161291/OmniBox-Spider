// @name 花都影视
// @author omnibox-spider
// @description 花都影视（huadu.huaduys.org）：MacCMS 系自研前台，全站 HTML 用数字实体编码（&#33457;）需先解码；列表 /vodshow/{分类}-11槽位.html（排序 time|hits|up + 字母 A-Z + 分页）、分页每页 40 条带「共N条/共M页」；详情 /voddetail{id}.html（无分隔符）、播放 /vodplay/{id}-{sid}-{nid}.html 的 player_data.url 是 base64→adoURIComponent 双层加密；m3u8 直链无防盗链（parse=0），封面图床 aa.3010.top 直出；【1.0.1】站点 href/data-original 全量数字实体编码适配（attr 自动解码）、详情 vd-line 信息与 cover-photo 封面提取、play 无 header 直连 m3u8
// @version 1.0.1
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/花都影视.js
// @dependencies axios

/**
 * ============ 花都影视（huadu.huaduys.org）OmniBox 采集源 ============
 *
 * 【站点事实（2026-12-15 实测，改代码前先读这段）】
 *  1) HTML 全站用「数字实体编码」输出中文：正文里的「花都影视」在源码里是
 *     `&#33457;&#37117;&#24433;&#35270;`。标签/属性名/URL 仍是纯 ASCII，
 *     所以**只对抽取出来的文本调用 decodeEntities，不要整体 unescape 后再正则**，
 *     否则 `&lt;` 之类会被还原成尖括号打断结构解析。
 *  2) 路由（不是标准 MacCMS，路径全都不带斜杠分隔）：
 *       首页      /
 *       分类列表  /vodshow/{slug}-{11槽位}.html     ← 真·分页列表
 *       大分类页  /vodtype/{slug}.html               ← 聚合页，3 块各 40 条、无分页，本脚本不用于分页
 *       详情      /voddetail{id}.html                ← 注意是 /voddetail31816.html，没有斜杠
 *       播放      /vodplay/{id}-{sid}-{nid}.html
 *       搜索      /vodsearch/{encodeURIComponent(kw)}----------{page}---.html
 *  3) ★ vodshow 的「11 槽位」模型（已逐条实测，错一个字符就返回 0 条）：
 *       把 slug 后面拆成 11 个空字段用 "-" 连接（= 11 个连字符）：
 *         f[1] = 排序 sort   （time 默认且**必须显式写**；hits=人气、up=点赞）
 *         f[4] = 字母 letter （A-Z，空=全部）
 *         f[7] = 页码 page   （第 1 页留空；第 2 页起写数字）
 *       例：
 *         /vodshow/guochanjingpin-----------.html          默认 p1
 *         /vodshow/guochanjingpin--------2---.html         p2
 *         /vodshow/guochanjingpin--hits---------.html      人气 p1
 *         /vodshow/guochanjingpin--hits------2---.html      人气 p2
 *         /vodshow/guochanjingpin--hits---A------.html     人气+字母 A（字母槽 f[4]）
 *         /vodshow/guochanjingpin-----A------.html          仅字母 A（= --time---A------）
 *       反例（写成 `--hits--------1---`）→ 200 但 0 条，别踩。
 *  4) 搜索 URL 是另一套 13 槽位：`kw` + 10 个 "-" + page + 3 个 "-" + ".html"。
 *     第 1 页也要显式写 1（`...----------1---.html`），实测 40 条/页，末页页数不足。
 *     站内有「搜索请间隔10秒」提示，搜索请求务必串行 + 退避。
 *  5) 分页统计在导航上方，是唯一的权威总数来源：
 *       共 <strong>383</strong> 条数据，当前第 <strong>1</strong> / 10 页
 *     每页固定 40 条（末页可能更少）。
 *  6) 列表卡片：
 *       <a class="stui-vodlist__thumb ..." href="/voddetail{id}.html" title="片名">
 *         <img src="/hdys/img/load.gif" data-original="https://aa.3010.top/upload/vod/{日期}/{hash}.jpg">
 *         <span class="pic-tag pic-tag-b">00:52:05</span>  时长
 *         <span class="pic-tag pic-tag-t">国产精品</span>  分类
 *         <span class="pic-tag pic-tag-l">👍 9</span>      点赞
 *         <span class="pic-tag pic-tag-r">197</span>       播放量
 *       ⚠️ img[src] 是 load.gif 占位图，真封面在 **data-original**。
 *       ⚠️ 首页第 1 个 vodlist 块是站外广告（href 指向 amazonaws / 博彩站），
 *          必须按 href 前缀 /voddetail 过滤，否则列表里会混进「开元棋牌」。
 *  7) 【播放·核心】播放页没有明文 m3u8，地址在：
 *       <script>var player_data={"encrypt":2,...,"url":"JTY4JTc0..."}</script>
 *     encrypt=2 的解密是**两层**，顺序不能反：
 *       ① base64 解码整个 url → 得到 `%68%74%74%70%73%3A%2F%2F...`
 *       ② 再 decodeURIComponent → https://cdn.2767.org/videos/2026/12/02/{hash}/{hash}/index.m3u8
 *     先 unquote 再 base64 是解不出来的。encrypt=1 时 url 是明文，直接透传。
 *     实测 m3u8 200（application/vnd.apple.mpegurl），分片 index0.ts 200，无 AES key 行、
 *     无 Referer 校验 → 直接 parse=0 交给播放器。
 *  8) 该站有频率风控：短时间内连打会直接 TCP reset（curl 返回 000 / 0 字节），
 *     等 30~60 秒即恢复。所以内置退避重试（3 次），列表抓取不要并发太高。
 *
 * 环境变量：
 *  HDYS_HOST     站点基址，默认 https://huadu.huaduys.org
 *  HDYS_UA       自定义 UA
 *  HDYS_TIMEOUT  单请求超时毫秒，默认 15000
 *  HDYS_RETRY    失败重试次数，默认 3
 */
const axios = require('axios');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[花都]';
const HOST = String(process.env.HDYS_HOST || 'https://huadu.huaduys.org').replace(/\/+$/, '');
const UA = String(process.env.HDYS_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const TIMEOUT = Math.max(5000, Number(process.env.HDYS_TIMEOUT || 15000) || 15000);
const RETRY = Math.max(1, Number(process.env.HDYS_RETRY || 3) || 3);
const PAGE_LIMIT = 40; // 站点每页固定 40 条

// 分类 slug（全部实测可用；'3' 是站内「全部」的数字别名）
const CATS = [
  { slug: '3', name: '全部' },
  { slug: 'zhongwenzimu', name: '中文字幕' },
  { slug: 'wuzimu', name: '无字幕' },
  { slug: 'guochan', name: '国产' },
  { slug: 'dongman', name: '动漫' },
  { slug: 'oumei', name: '欧美' },
  { slug: 'guochanjingpin', name: '国产精品' },
  { slug: 'guochanchuanmei', name: '国产传媒' },
  { slug: 'tangxinVlog', name: '糖心Vlog' },
  { slug: 'zhongziwuma', name: '中字无码' },
  { slug: 'zhongziyouma', name: '中字有码' },
  { slug: 'zhongzilifan', name: '中字里番' },
  { slug: '3Ddongman', name: '3D动漫' },
  { slug: 'AIduanju', name: 'AI短剧' },
  { slug: 'bubingwuma', name: '步兵无码' },
  { slug: 'qibingyouma', name: '骑兵有码' },
  { slug: 'oumeizhongzi', name: '欧美中字' },
];
const SORTS = [['time', '按时间'], ['hits', '按人气'], ['up', '按点赞']];
const LETTERS = ['', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'];

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base || HOST).href; } catch (_) { return ''; } }

/* ---------------- 实体解码（只用于抽取出的文本，不整体 unescape） ---------------- */
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', emsp: ' ', ensp: ' ' };
function decodeEntities(s) {
  if (!s) return '';
  return String(s).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, ent) => {
    if (ent.charAt(0) === '#') {
      const hex = ent.charAt(1) === 'x' || ent.charAt(1) === 'X';
      const n = parseInt(hex ? ent.slice(2) : ent.slice(1), hex ? 16 : 10);
      if (Number.isFinite(n) && n >= 0 && n <= 0x10ffff) {
        try { return String.fromCodePoint(n); } catch (_) { return m; }
      }
      return m;
    }
    const v = NAMED[ent.toLowerCase()];
    return v === undefined ? m : v;
  });
}
function clean(s) { return decodeEntities(text(s)).replace(/[\u00a0\u200b]/g, ' ').replace(/\s+/g, ' ').trim(); }

/* ---------------- 抓取（带退避重试，站点会 TCP reset 限流） ---------------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};
async function fetchHtml(pathname) {
  const url = /^https?:\/\//i.test(pathname) ? pathname : `${HOST}${pathname}`;
  let lastErr = null;
  for (let i = 1; i <= RETRY; i++) {
    try {
      const res = await axios.get(url, {
        timeout: TIMEOUT, headers: { ...HEADERS, Referer: `${HOST}/` },
        validateStatus: () => true, responseType: 'text', maxRedirects: 5,
      });
      if (res.status === 200 && res.data) return String(res.data);
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (e) { lastErr = e; }
    if (i < RETRY) await sleep(1500 * i);
  }
  throw new Error(`${lastErr ? lastErr.message : '抓取失败'} @ ${url}`);
}

/* ---------------- URL 模板 ---------------- */
/** vodshow 11 槽位：f[1]=sort f[4]=letter f[7]=page */
function catPath(slug, sort, letter, page) {
  const f = new Array(11).fill('');
  if (sort && sort !== 'time') f[1] = sort;
  if (letter) f[4] = String(letter).toUpperCase();
  if (page && page > 1) f[7] = String(page);
  return `/vodshow/${slug}-${f.join('-')}.html`;
}
/** 搜索 13 槽位：kw + 10 个 '-' + page + 3 个 '-' */
function searchPath(kw, page) {
  return `/vodsearch/${encodeURIComponent(kw)}${'-'.repeat(10)}${page}${'-'.repeat(3)}.html`;
}

/* ---------------- 列表解析 ---------------- */
const RE_ANCHOR = /<a[^>]+class="[^"]*stui-vodlist__thumb[^"]*"[^>]*>/gi;
function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'))
    || tag.match(new RegExp(`\\b${name}='([^']*)'`, 'i'));
  return m ? decodeEntities(m[1]) : '';
}

/** 解析一个列表页 HTML → { list, total, page, pagecount } */
function parseList(html) {
  const src = String(html || '');
  const anchors = [];
  RE_ANCHOR.lastIndex = 0;
  let m;
  while ((m = RE_ANCHOR.exec(src)) !== null) anchors.push({ idx: m.index, tag: m[0] });
  const list = [];
  const seen = new Set();
  for (let i = 0; i < anchors.length; i++) {
    const { idx, tag } = anchors[i];
    const href = attr(tag, 'href');
    const idm = href.match(/^\/voddetail(\d+)\.html/i) || href.match(/\/voddetail(\d+)\.html/i);
    if (!idm) continue; // 站外广告卡片（amazonaws / 博彩站）没有 voddetail
    const id = idm[1];
    if (seen.has(id)) continue;
    const end = i + 1 < anchors.length ? anchors[i + 1].idx : Math.min(src.length, idx + 2400);
    const seg = src.slice(idx, end);
    const img = seg.match(/<img[^>]+>/i);
    let pic = img ? (attr(img[0], 'data-original') || attr(img[0], 'src')) : '';
    if (/\/load\.(?:gif|webp|jpg|png)|^\/hdys\//i.test(pic)) pic = '';
    const tagCls = (cls) => {
      const mm = seg.match(new RegExp(`<span[^>]*class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</span>`, 'i'));
      return mm ? clean(mm[1].replace(/<[^>]+>/g, '')) : '';
    };
    const title = clean(attr(tag, 'title'))
      || clean((() => { const h = seg.match(/<h4[^>]*class="[^"]*title[^"]*"[^>]*>[\s\S]*?<a[^>]*title="([^"]*)"/i); return h ? h[1] : ''; })())
      || `视频 ${id}`;
    const date = (() => {
      const d = seg.match(/<span[^>]*class="[^"]*text-muted[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
      return d ? clean(d[1].replace(/<[^>]+>/g, '')) : '';
    })();
    const views = (() => {
      const v = seg.match(/<span[^>]*class="[^"]*pull-right[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
      return v ? clean(v[1].replace(/<[^>]+>/g, '')) : '';
    })();
    seen.add(id);
    list.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic ? absUrl(pic) : '',
      vod_remarks: [tagCls('pic-tag-b'), tagCls('pic-tag-l'), date, views].filter(Boolean).join(' · '),
      vod_content: tagCls('pic-tag-t') ? `分类：${tagCls('pic-tag-t')}` : '',
    });
  }
  // 「共&nbsp;383&nbsp;条数据，当前第&nbsp;1&nbsp;/&nbsp;10&nbsp;页」——唯一权威总数来源
  // 站点用 &nbsp; 而不是普通空格，必须先把实体换成空格再匹配
  const sm = src.match(/<span[^>]*class="[^"]*stats-text[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  const flat = decodeEntities((sm ? sm[1] : src).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  const st = flat.match(/共\s*(\d+)\s*条数据，当前第\s*(\d+)\s*\/\s*(\d+)\s*页/);
  const total = st ? Number(st[1]) : list.length;
  const cur = st ? Number(st[2]) : 1;
  const pagecount = st ? Number(st[3]) : (list.length ? 1 : 0);
  return { list, total, page: cur, pagecount };
}

/* ---------------- 参数拾取 ---------------- */
function pickPage(p) {
  const n = Number((p && (p.page || p.pageNum || p.pg)) || 1);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}
function filtersOf(p) { return (p && (p.filters || p.filter)) || {}; }
function pickSort(p) {
  const f = filtersOf(p);
  const raw = String((p && (p.sort || p.order)) || f.sort || '').trim();
  return SORTS.some((x) => x[0] === raw) ? raw : 'time';
}
function pickLetter(p) {
  const f = filtersOf(p) || {};
  const ext = (p && (p.extend || p.ext || p.extension)) || {};
  const raw = String((p && p.letter) || f.letter || ext.letter || '').trim().toUpperCase();
  return LETTERS.includes(raw) ? raw : '';
}
/**
 * OmniBox 前端约定：filters = { 分类ID: [ { key, name, init, value: [{name,value}] } ] }
 * 站点每个分类页都有同一套「按时间/按人气/按点赞」+「按字母 A-Z」，所以每个分类都给两组。
 */
function buildFilters(cats) {
  const list = cats && cats.length ? cats : CATS;
  const sortRow = { key: 'sort', name: '排序', init: 'time', value: SORTS.map(([value, name]) => ({ name, value })) };
  const letterRow = { key: 'letter', name: '字母', init: '', value: LETTERS.map((l) => ({ name: l || '全部', value: l })) };
  const out = {};
  for (const c of list) out[c.slug] = [sortRow, letterRow];
  return out;
}
function emptyPage(page) { return { page: page || 1, pagecount: 0, total: 0, limit: 0, list: [] }; }

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const html = await fetchHtml('/');
    const { list } = parseList(html);
    log('info', `home class=${CATS.length} list=${list.length}`);
    return {
      class: CATS.map((c) => ({ type_id: c.slug, type_name: c.name })),
      filters: buildFilters(CATS),
      list: list.slice(0, 120),
    };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: [], filters: {}, list: [] };
  }
}

async function category(params) {
  const p = params || {};
  let cid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const page = pickPage(p);
  const sort = pickSort(p);
  const letter = pickLetter(p);
  try {
    if (!cid || cid === 'all') cid = '3';
    // 兼容传中文分类名
    if (!/^[A-Za-z0-9]+$/.test(cid)) {
      const hit = CATS.find((c) => c.name === cid);
      if (hit) cid = hit.slug;
    }
    const path = catPath(cid, sort, letter, page);
    const res = parseList(await fetchHtml(path));
    log('info', `category ${cid} sort=${sort} letter=${letter || '-'} page=${res.page}/${res.pagecount} list=${res.list.length}`);
    return { page: res.page, pagecount: res.pagecount, total: res.total, limit: PAGE_LIMIT, filters: buildFilters(), list: res.list };
  } catch (e) {
    log('error', `category ${cid} ${e.message}`);
    return emptyPage(page);
  }
}

async function search(params) {
  const p = params || {};
  const kw = clean(p.keyword || p.wd || p.q || p.key || '');
  if (!kw) return emptyPage(1);
  const page = pickPage(p);
  try {
    // 站内有「搜索请间隔10秒」，这里串行且失败退避
    const res = parseList(await fetchHtml(searchPath(kw, page)));
    log('info', `search "${kw}" page=${res.page}/${res.pagecount} list=${res.list.length}`);
    return { page: res.page, pagecount: res.pagecount, total: res.total, limit: PAGE_LIMIT, list: res.list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return emptyPage(page);
  }
}

/** 详情页 label→value 对：名称/标题/演员/分类/日期/时长 */
function parseDetailInfo(html) {
  const out = {};
  const re = /<strong[^>]*class="[^"]*label-width[^"]*"[^>]*>([\s\S]*?)<\/strong>\s*<span[^>]*class="[^"]*detail-content[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const k = clean(m[1].replace(/[:：\s]+$/, ''));
    const v = clean(m[2].replace(/<[^>]+>/g, ' '));
    if (k && v) out[k] = v;
  }
  // 新版详情布局：<div class="vd-line"><strong>演员</strong><div class="vd-tags">...</div></div>
  const marks = [];
  const vre = /<div[^>]*class="[^"]*\bvd-line\b[^"]*"[^>]*>/gi;
  while ((m = vre.exec(html)) !== null) marks.push(m.index);
  for (let i = 0; i < marks.length; i++) {
    const seg = html.slice(marks[i], i + 1 < marks.length ? marks[i + 1] : marks[i] + 3000);
    const sm = seg.match(/<strong[^>]*>([\s\S]*?)<\/strong>([\s\S]*)/i);
    if (!sm) continue;
    const k = clean(sm[1].replace(/[:：\s]+$/, ''));
    const v = clean(sm[2].replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' '));
    if (k && v && !out[k]) out[k] = v;
  }
  return out;
}

async function detail(params) {
  const p = typeof params === 'string' ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  const idm = raw.match(/(\d+)/);
  if (!idm) return { list: [] };
  const vid = idm[1];
  try {
    const path = `/voddetail${vid}.html`;
    const html = await fetchHtml(path);
    const info = parseDetailInfo(html);
    const title = (() => {
      const t = html.match(/<title>([\s\S]*?)<\/title>/i);
      const s = t ? clean(t[1]) : '';
      const mm = s.match(/^《(.+?)》/);
      return mm ? mm[1] : s.replace(/详情介绍.*$/, '');
    })();
    const name = info['名称'] || title || info['标题'] || `视频 ${vid}`;
    const desc = [
      info['标题'], info['类别'] && info['类别'] !== name ? `类别：${info['类别']}` : '',
      info['演员'] ? `演员：${info['演员']}` : '', info['分类'] ? `分类：${info['分类']}` : '',
      info['日期'] ? `日期：${info['日期']}` : '', info['时长'] ? `时长：${info['时长']}` : '',
    ].filter(Boolean).join('\n');
    // 封面：新版为 <img class="cover-photo" src="https://aa.3010.top/...">，部分属性为数字实体编码
    const pic = (() => {
      const imgs = html.match(/<img\b[^>]*>/gi) || [];
      for (const tg of imgs) {
        const p = attr(tg, 'data-original') || attr(tg, 'src');
        if (!p || /^data:/i.test(p)) continue;
        const full = absUrl(p);
        if (!full || /\/load\.(?:gif|webp)|banner-src|placeholder/i.test(full)) continue;
        if (/\/upload\/vod\//i.test(full) || /aa\.3010\.top/i.test(full) || /\.(jpe?g|webp|png)(?:\?|$)/i.test(full)) return full;
      }
      return '';
    })();
    // 播放列表（href 也可能是数字实体编码，逐标签取属性后解码）
    const eps = [];
    const seen = new Set();
    const aRe = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = aRe.exec(html)) !== null) {
      const hm = m[0].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (!hm) continue;
      const href = decodeEntities(hm[1] !== undefined ? hm[1] : hm[2]);
      let pm = href.match(/(?:^|\/)(?:vodplay\/)?(\d+-\d+-\d+)\.html(?:\?|$)/i);
      if (!pm) {
        try {
          const up = new URL(href, HOST).pathname.match(/^\/vodplay\/(\d+-\d+-\d+)\.html$/i);
          if (up) pm = [up[0], up[1]];
        } catch (_) {}
      }
      if (!pm || !pm[1]) continue;
      const pid = pm[1];
      if (seen.has(pid)) continue;
      seen.add(pid);
      eps.push({ name: clean(m[1].replace(/<[^>]+>/g, ' ')) || `第${eps.length + 1}集`, playId: pid });
    }
    const item = {
      vod_id: vid,
      vod_name: name,
      vod_pic: pic,
      vod_content: desc,
      type_name: info['分类'] || '',
      vod_remarks: info['时长'] || '',
      vod_year: (String(info['日期'] || '').match(/(\d{4})/) || [])[1] || '',
      vod_play_from: '花都线路',
      vod_play_url: eps.length ? `正片$${eps[0].playId}` : '',
      vod_play_sources: eps.length ? [{ name: '花都线路', episodes: eps }] : undefined,
    };
    log('info', `detail ${vid} name=${name.slice(0, 30)} eps=${eps.length}`);
    return { list: [item] };
  } catch (e) {
    log('error', `detail ${vid} ${e.message}`);
    return { list: [] };
  }
}

/** player_data 解密：encrypt=2 → base64 → utf8 → decodeURIComponent（顺序不可反） */
function decodePlayUrl(data) {
  if (!data) return '';
  const url = text(data.url);
  if (!url) return '';
  const enc = Number(data.encrypt || 0);
  if (enc === 1) return /^https?:\/\//i.test(url) ? url : url;
  // 先 base64 解，再 unquote；两种顺序都试一遍，谁出 http(s) 用谁
  const tries = [];
  try {
    const b = Buffer.from(url, 'base64').toString('utf8');
    tries.push(b);
    try { tries.push(decodeURIComponent(b)); } catch (_) {}
  } catch (_) {}
  try { tries.push(decodeURIComponent(url)); } catch (_) {}
  tries.push(url);
  for (const t of tries) {
    const s = String(t || '').trim();
    if (/^https?:\/\/[^\s]+$/i.test(s)) return s;
    // 部分老数据是 `//host/path` 形式
    if (/^\/\/[^\s]+$/i.test(s)) return `https:${s}`;
  }
  return '';
}

/** 从播放页 HTML 里抠出 player_data（平衡括号扫描，url 里可能带 } 之外的任意字符） */
function parsePlayerData(html) {
  const src = String(html || '');
  const i = src.indexOf('player_data');
  if (i < 0) return null;
  const start = src.indexOf('{', i);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let j = start; j < src.length; j++) {
    const c = src[j];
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
  try { return JSON.parse(src.slice(start, end)); } catch (_) { return null; }
}

async function play(params) {
  const p = typeof params === 'string' ? { playId: params } : (params || {});
  const raw = String(p.playId || p.play_id || p.id || p.url || '').trim();
  const flag = String(p.flag || '花都线路');
  const header = {}; // m3u8/分片实测 ACAO:* 无防盗链，空 header 避免宿主 proxy-play
  log('info', `play 入口 playId=${raw.slice(0, 80)} flag=${flag}`);
  try {
    if (!raw) throw new Error('playId 为空');
    let url = '';
    if (/^https?:\/\/[^\s]+\.(m3u8|mp4|flv|ts|mkv)(\?|#|$)/i.test(raw)) {
      url = raw; // 已是媒体直链
      log('info', 'play 命中媒体直链透传');
    } else {
      // 支持：31816-1-1 / /vodplay/31816-1-1.html / 完整播放页 URL
      const pid = (raw.match(/(\d+-\d+-\d+)/) || [])[1];
      const idOnly = pid ? '' : (raw.match(/(\d+)/) || [])[1];
      const path = pid ? `/vodplay/${pid}.html` : (idOnly ? `/vodplay/${idOnly}-1-1.html` : '');
      if (!path) throw new Error('无法解析播放 id');
      const html = await fetchHtml(path);
      const data = parsePlayerData(html);
      if (!data) throw new Error('播放页未找到 player_data');
      url = decodePlayUrl(data);
      if (!url) throw new Error(`player_data 解密失败 encrypt=${data.encrypt}`);
      log('info', `play 解密 → ${url.slice(0, 120)}`);
    }
    return { parse: 0, jx: 0, url, urls: [{ name: '正片', url }], flag, header, danmaku: '' };
  } catch (e) {
    log('error', `play ${raw.slice(0, 60)} ${e.message}`);
    return { urls: [], flag, header, parse: 1, danmaku: '' };
  }
}
