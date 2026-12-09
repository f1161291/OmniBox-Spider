// @name 图图短剧
// @author omnibox-spider
// @description 图图短剧(tutudj.cc) 采集源：MacCMS 风格 SSR 短剧站；9 个分类（犯罪/奇幻/灾难/悬疑/动作/科幻/爱情/恐怖/全部）；详情页列出全部分集，播放地址取 #play-box[data-play]；★ 站点分类筛选是空壳（各分类返回同一批内容），脚本改为按分类名本地过滤；★ 封面域 fffgood.com 已失效，自动映射到 pic.feifeixiang.com
// @version 1.0.4
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/短剧/图图短剧.js
// @dependencies axios,cheerio

/**
 * ============ 图图短剧（www.tutudj.cc）OmniBox 采集源 ============
 *
 * 【站点事实（2026-12-09 实测）】
 *  1) 程序：MacCMS 改版（shoutu 主题），纯服务端渲染，HTTP/2 + nginx。
 *     首页 title「图图短剧」，标语「免费观看短剧不付费」。
 *  2) 路由：
 *       首页        /
 *       分类        /type/{typeId}.html          （typeId 见 CATEGORIES）
 *       分类分页    /show/{typeId}--------{page}---.html
 *       详情        /video/{id}.html
 *       播放        /play/{id}-{sid}-{n}.html
 *       搜索(片名)  /search/{kw}-------------.html          （13 个横线）
 *       搜索(演员)  /search/-{kw}------------.html          （前导横线 + 12 个横线）
 *       搜索分页    /search/{kw}----------{page}---.html
 *       首页栏目    /label/boy.html（男频爽剧）、/label/girl.html（女频爽剧）
 *     ⚠️ /label/*.html 与 /index.php/vod/type/id/1.html 都是空壳（200 但 0 条），
 *        唯一能出数据的入口是 /type/{n}.html 和 /show/{tid}--------{p}---.html。
 *
 *  3) ★ 分类筛选是空壳（写源时最大的坑）：
 *     /type/1.html、/type/21.html(犯罪)、/type/22.html(奇幻)、/type/6.html(动作)、
 *     /type/9.html(恐怖) …… 返回的 30 条 video id **完全相同**（id 集合 md5 一致），
 *     页面差异只有三处：<title>、box_title 的文字、分页链接里的 typeId。
 *     实测 /show/{tid}--------{p}---.html 也一样（type1/21/6/22 首页 id 集合 md5 相同）。
 *     → 站点的 type 参数没有真正参与过滤，只用于生成链接。
 *     → 脚本改为：拉 /type/1.html 的全量列表（30 条/页，共 663 页），
 *        再按 CATEGORIES 里的关键词在**标题 + 详情分类名**上做本地过滤。
 *
 *  4) 列表卡片：
 *       <ul class="img-list"><li><a href="/video/{id}.html" title="片名">
 *         <span><img class="lazyload" src=".../load.png" data-original="{封面URL}"></span>
 *         <h2><p class="txt-ov">片名</p></h2></a></li>
 *     ⚠️ img[src] 是 load.png 占位图，真实封面在 **data-original**。
 *
 *  5) 【播放·核心】播放页 /play/{id}-{sid}-{n}.html 的 #play-box 元素上带全部信息：
 *       <div class="video-iframe get-hits" id="play-box"
 *            data-id="18924" data-mid="1" data-sid="1" data-nid="1"
 *            data-title="第001集" data-play="https://vod.feifei-online.com/20260402/501168_d01a31e2/index.m3u8"
 *            data-limit="12" data-next="/play/18924-1-2.html" ...>
 *     → data-play 就是 m3u8 直链。实测 index.m3u8 是**清晰度索引**，
 *       内含 #EXT-X-STREAM-INF 指向 2000k/hls/mixed.m3u8（二级清单），
 *       二级清单里的 .ts 分片 200 可播（约 1.1MB/片，H.264+AAC）。
 *       ⚠️ 宿主实测「直接吃 index.m3u8」会**加载不出来**（用户 19882/19881 实测），
 *          而 index.m3u8 的子 URI 是相对路径（2000k/hls/mixed.m3u8）、里面没有
 *          #EXTINF —— 只认 media 清单/不做相对解析的播放器直接判加载失败。
 *          v1.0.3 起脚本自己解析 master → media 清单（resolveMediaUrl），
 *          返回带 #EXTINF 的 mixed.m3u8；解析失败则原样回退。
 *
 *  6) 分集：详情页 /video/{id}.html 的 section.video_list 里列出**全部分集**链接
 *     <a href="/play/18924-1-1.html" class="btn-default txt-ov">第001集</a>
 *     实测一剧 120 集（18924），也有 13 集（19882）、115 集（19848）。
 *     只有 1 个播放源（sid 恒为 1），所以每个分集都是独立播放入口。
 *
 *  7) ★ 封面域失效：data-original 里的 fffgood.com 已整体挂掉（curl 返回 000，
 *     两个 IP 162.209.128.126 / 23.225.140.69 都不通），占列表封面约 97%（29/30）。
 *     但**同一路径**换到 pic.feifeixiang.com 就能取到（实测 29/29 全部 200）。
 *     → 脚本做域名映射：fffgood.com → pic.feifeixiang.com。
 *     ⚠️ 映射后仍是原图，首页 29 张合计 10MB（单张 12KB~1.5MB），
 *        base64 内联会让宿主响应 JSON 涨到 13MB —— 故设 TT_COVER_MAX（默认 200KB）
 *        超过就退回直链（映射后的域可直连，播放器/宿主能正常取图）。
 *
 *  8) 其它：详情页有主角、分类、状态、简介；封面在 detail-pic 的 <img src>。
 *     详情页分类字段恒为「短剧」，与 type 页的分类名不一致 —— 因此本地过滤
 *     只能靠片名关键词，分类匹配率有限（这正是站点分类空壳的连带后果）。
 *
 * 【环境变量】
 *   TT_HOST        站点地址，默认 https://www.tutudj.cc
 *   TT_UA          自定义 User-Agent（默认 Chrome 134）
 *   TT_TIMEOUT     单请求超时毫秒，默认 15000
 *   TT_COVER       设为 0 关闭封面内联（默认内联成 data:image）
 *   TT_COVER_CONC  封面内联并发，默认 6
 *   TT_COVER_MAX   单张封面内联体积上限字节，默认 204800（200KB）；超过则用直链
 *   TT_CAT_FILTER  设为 0 关闭分类本地过滤（默认开启）
 *   TT_CAT_POOL    分类过滤时一次翻多少页扩大候选池，默认 4（1~8）
 */

const axios = require('axios');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[tt]';
const HOST = String(process.env.TT_HOST || 'https://www.tutudj.cc').replace(/\/+$/, '');
const UA = String(process.env.TT_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.TT_TIMEOUT || 15000) || 15000);
const COVER_INLINE = String(process.env.TT_COVER || '') !== '0';
const COVER_CONC = Math.max(1, Math.min(12, Number(process.env.TT_COVER_CONC || 6) || 6));
/** 单张封面内联体积上限（字节），超过就退回直链 */
const COVER_MAX_BYTES = Math.max(64 * 1024, Number(process.env.TT_COVER_MAX || 200 * 1024) || 200 * 1024);
const CAT_FILTER = String(process.env.TT_CAT_FILTER || '') !== '0';

/** 站内分类（typeId + 名称 + 过滤关键词） */
const CATEGORIES = [
  { type_id: '1', type_name: '全部', kw: [] },
  { type_id: '21', type_name: '犯罪', kw: ['犯罪', '罪', '案', '警', '探'] },
  { type_id: '22', type_name: '奇幻', kw: ['奇幻', '玄幻', '仙', '神', '魔', '龙'] },
  { type_id: '23', type_name: '灾难', kw: ['灾难', '末日', '灾', '兽', '尸'] },
  { type_id: '24', type_name: '悬疑', kw: ['悬疑', '谜', '凶', '案发', '密'] },
  { type_id: '6', type_name: '动作', kw: ['动作', '武', '打', '战', '侠', '枪'] },
  { type_id: '8', type_name: '科幻', kw: ['科幻', '星', '宇宙', '未来', '机', 'AI'] },
  { type_id: '7', type_name: '爱情', kw: ['爱情', '爱', '恋', '婚', '情', '甜'] },
  { type_id: '9', type_name: '恐怖', kw: ['恐怖', '鬼', '诡', '灵', '怪', '惊悚'] },
];
const CAT_MAP = new Map(CATEGORIES.map((c) => [String(c.type_id), c]));
/** 分类本地过滤时一次翻多少页扩大候选池（单页 30 条命中率太低） */
const CAT_POOL_PAGES = Math.max(1, Math.min(8, Number(process.env.TT_CAT_POOL || 4) || 4));

/** 失效封面域 → 可用域（同一路径，实测 10/10 命中） */
const COVER_HOST_MAP = { 'fffgood.com': 'pic.feifeixiang.com' };

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

/* ---------------- 基础工具 ---------------- */
function log(level, msg) {
  try { process.stderr.write(`${PREFIX} [${level}] ${msg}\n`); } catch (_) {}
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
}
function text(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'object') return String(v.name || v.title || v.value || '').trim();
  return String(v).trim();
}
function decodeHtml(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
function absUrl(href, base) {
  const s = String(href || '').trim();
  if (!s) return '';
  if (s.startsWith('data:')) return s;
  try { return new URL(s, base || HOST).href; } catch (_) { return ''; }
}
/** 封面域映射：fffgood.com 已挂，换成 pic.feifeixiang.com */
const mappedHostNotice = new Set();
function mapCoverHost(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  for (const [dead, live] of Object.entries(COVER_HOST_MAP)) {
    if (u.includes(`//${dead}/`)) {
      // 每个失效域名只提示一次，否则 30 条列表会刷 30 行同样的日志
      if (!mappedHostNotice.has(dead)) {
        mappedHostNotice.add(dead);
        log('info', `封面域 ${dead} 已失效，已映射到 ${live}`);
      }
      return u.replace(`//${dead}/`, `//${live}/`);
    }
  }
  return u;
}

/** 页面请求（带 UA；本站在 http2 + nginx 下无需特殊头） */
async function fetchHtml(pathOrUrl) {
  const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${HOST}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
  const res = await axios.get(url, {
    timeout: TIMEOUT,
    responseType: 'text',
    transformResponse: [(d) => d],
    validateStatus: () => true,
    maxRedirects: 5,
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Referer': `${HOST}/`,
    },
  });
  const code = res.status || 0;
  const body = typeof res.data === 'string' ? res.data : String(res.data || '');
  if (code !== 200) throw new Error(`HTTP ${code}`);
  if (!body) throw new Error('空响应');
  return body;
}

/* ---------------- 封面内联 ---------------- */
const coverCache = new Map();
/** 超限未内联的封面统计（只在收尾汇总打一行，避免刷屏） */
const coverOversize = { count: 0, bytes: 0 };
function sniffImageType(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (buf.slice(0, 4).toString() === 'GIF8') return 'image/gif';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return '';
}
async function fetchCoverBinary(url) {
  const res = await axios.get(url, {
    timeout: 9000,
    responseType: 'arraybuffer',
    validateStatus: () => true,
    maxRedirects: 5,
    headers: { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8', 'Referer': `${HOST}/` },
  });
  if (res.status !== 200 || !res.data) return null;
  return Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data);
}
async function resolveCover(url) {
  const u = mapCoverHost(url);
  if (!u) return '';
  if (u.startsWith('data:')) return u;
  const abs = absUrl(u, HOST);
  if (!abs || !COVER_INLINE) return abs || u;
  if (coverCache.has(abs)) return coverCache.get(abs);
  let out = abs;
  try {
    const buf = await fetchCoverBinary(abs);
    if (buf) {
      const mime = sniffImageType(buf);
      // ★ 超大图不再内联：本站首页 29 张封面原图合计 10MB，base64 后 13MB，
      //   整个塞进宿主响应 JSON 会让首页加载极慢。超过上限就退回直链（映射后的域可直连）。
      if (mime && buf.length <= COVER_MAX_BYTES) {
        out = `data:${mime};base64,${buf.toString('base64')}`;
      } else if (mime) {
        coverOversize.count++;
        coverOversize.bytes += buf.length;
      }
    }
  } catch (_) {}
  if (coverCache.size > 400) coverCache.clear();
  coverCache.set(abs, out);
  return out;
}
async function fillCovers(list) {
  if (!COVER_INLINE || !Array.isArray(list) || !list.length) return list;
  let idx = 0;
  const workers = Array.from({ length: Math.min(COVER_CONC, list.length) }, async () => {
    while (idx < list.length) {
      const i = idx++;
      if (list[i].vod_pic) list[i].vod_pic = await resolveCover(list[i].vod_pic);
    }
  });
  await Promise.all(workers);
  return list;
}

/* ---------------- 列表解析 ---------------- */
/** 解析 ul.img-list > li 卡片；封面取 img[data-original]（src 是 load.png 占位图） */
function parseList(html, base) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const out = [];
  const seen = new Set();
  $('ul.img-list li').each((_, el) => {
    const $el = $(el);
    const a = $el.find('a[href*="/video/"]').first();
    const href = text(a.attr('href'));
    const m = href.match(/\/video\/(\d+)\.html/);
    if (!m) return;
    const id = m[1];
    if (seen.has(id)) return;
    const img = $el.find('img').first();
    const pic = text(img.attr('data-original') || img.attr('data-src') || img.attr('src'));
    const title = text(a.attr('title')) || text($el.find('.txt-ov').first().text()) || text(img.attr('alt'));
    if (!title) return;
    seen.add(id);
    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic ? absUrl(mapCoverHost(pic), base) : '',
      vod_remarks: '',
    });
  });
  return out;
}
/** 分页：解析 .mac_pages .page_info 里的最大页码 */
function parsePageCount(html, page) {
  let max = Number(page) || 1;
  const s = String(html || '');
  const scope = (s.match(/<div class="page_info">[\s\S]*?<\/div>/i) || [s])[0];
  const re = /\/show\/(\d+)-+(\d+)-+\.html/gi;
  let m;
  while ((m = re.exec(scope)) !== null) {
    const n = Number(m[2]) || 0;
    if (n > max && n < 100000) max = n;
  }
  const re2 = /第(\d+)页/g;
  while ((m = re2.exec(scope)) !== null) {
    const n = Number(m[1]) || 0;
    if (n > max && n < 100000) max = n;
  }
  return Math.max(1, max);
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const html = await fetchHtml('/type/1.html');
    const list = await fillCovers(parseList(html, HOST));
    logCoverOversize();
    log('info', `home list=${list.length}`);
    return {
      class: CATEGORIES.map((c) => ({ type_id: c.type_id, type_name: c.type_name })),
      filters: buildFilters(),
      list,
    };
  } catch (e) {
    log('error', `home 失败: ${e.message}`);
    return {
      class: CATEGORIES.map((c) => ({ type_id: c.type_id, type_name: c.type_name })),
      filters: buildFilters(),
      list: [],
    };
  }
}

/** 超限封面只在列表收尾汇总一行（避免每张图打一行日志） */
function logCoverOversize() {
  if (!coverOversize.count) return;
  log('info', `封面 ${coverOversize.count} 张超过 ${(COVER_MAX_BYTES / 1024).toFixed(0)}KB 内联上限（共 ${(coverOversize.bytes / 1024 / 1024).toFixed(1)}MB），已改用直链`);
  coverOversize.count = 0;
  coverOversize.bytes = 0;
}

function buildFilters() {
  const filters = {};
  for (const c of CATEGORIES) {
    filters[c.type_id] = [{
      key: 'sort', name: '排序', init: 'new',
      value: [{ name: '最新', value: 'new' }, { name: '热门', value: 'hot' }],
    }];
  }
  return filters;
}
function pickFilter(p, key, alias) {
  const src = (p && (p.filters || p.extend || p.ext || p.filter)) || {};
  if (typeof src !== 'object') return '';
  const v = src[key] ?? (alias ? src[alias] : undefined);
  return String(Array.isArray(v) ? (v[0] || '') : (v || '')).trim();
}

async function category(params) {
  const p = params || {};
  const tid = String(p.categoryId || p.type_id || p.tid || '').trim() || '1';
  const page = Math.max(1, Number(p.page || 1) || 1);
  const cat = CAT_MAP.get(tid);
  try {
    // ★ 站点 type 参数不参与过滤（各分类返回同一批内容），只能拉全量再本地过滤。
    //   单页 30 条按片名关键词命中率很低，所以一次多翻几页扩大候选池再过滤。
    const POOL = cat && CAT_FILTER && cat.kw.length ? CAT_POOL_PAGES : 1;
    let raw = [];
    let pagecount = page;
    for (let i = 0; i < POOL; i++) {
      const pnum = page + i;
      const path = pnum > 1 ? `/show/1--------${pnum}---.html` : '/type/1.html';
      const html = await fetchHtml(path);
      const rows = parseList(html, HOST);
      pagecount = Math.max(pagecount, parsePageCount(html, pnum));
      for (const r of rows) raw.push(r);
      if (!rows.length) break;
    }
    // 去重（多页之间可能有重叠）
    const seen = new Set();
    let all = raw.filter((v) => (seen.has(v.vod_id) ? false : (seen.add(v.vod_id), true)));

    let list = all;
    if (cat && CAT_FILTER && cat.kw.length) {
      const before = all.length;
      const hit = all.filter((v) => {
        const t = String(v.vod_name || '');
        return cat.kw.some((k) => t.includes(k));
      });
      if (hit.length) {
        list = hit;
        log('info', `category ${cat.type_name} 本地过滤 ${before} -> ${list.length}（站点 type 参数不生效，只能按片名关键词过滤）`);
      } else {
        // 关键词一个都没命中 → 退回未过滤列表，避免分类页空白
        list = all;
        log('info', `category ${cat.type_name} 关键词无命中（${before} 条），返回未过滤列表`);
      }
    }
    list = await fillCovers(list);
    logCoverOversize();
    log('info', `category ${tid} page=${page} list=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * 30, limit: 30, list };
  } catch (e) {
    log('error', `category ${tid} page=${page} 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const keyword = String(p.keyword || p.wd || p.q || p.key || '').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (!keyword) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  const enc = encodeURIComponent(keyword);
  try {
    // ★ 站内搜索有两种形态：
    //   /search/{kw}-------------.html   → 搜**片名**（首页搜索框就是这个形态）
    //   /search/-{kw}------------.html   → 搜**演员**（详情页主角链接是这个形态）
    //   两种都试，合并去重。
    const urls = page > 1
      ? [
        `/search/${enc}----------${page}---.html`,
        `/search/-${enc}---------${page}---.html`,
      ]
      : [
        `/search/${enc}-------------.html`,
        `/search/-${enc}------------.html`,
      ];
    const seen = new Set();
    const merged = [];
    let pagecount = page;
    for (const u of urls) {
      try {
        const html = await fetchHtml(u);
        const rows = parseList(html, HOST);
        for (const r of rows) {
          if (seen.has(r.vod_id)) continue;
          seen.add(r.vod_id);
          merged.push(r);
        }
        pagecount = Math.max(pagecount, parsePageCount(html, page));
      } catch (e) {
        log('warn', `search ${u} 失败: ${e.message}`);
      }
    }
    const list = await fillCovers(merged);
    logCoverOversize();
    log('info', `search "${keyword}" page=${page} list=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * 30, limit: 30, list };
  } catch (e) {
    log('error', `search "${keyword}" 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

/** 从详情页解析分集列表（section.video_list 里的 a[href^="/play/"]） */
function parseEpisodes(html) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const eps = [];
  const seen = new Set();
  $('section.video_list a[href*="/play/"], .video_list a[href*="/play/"]').each((_, el) => {
    const $el = $(el);
    const href = text($el.attr('href'));
    const m = href.match(/\/play\/(\d+)-(\d+)-(\d+)\.html/);
    if (!m) return;
    const key = `${m[1]}-${m[2]}-${m[3]}`;
    if (seen.has(key)) return;
    seen.add(key);
    eps.push({
      name: text($el.text()) || `第${m[3]}集`,
      playId: href.startsWith('/') ? href : `/${href}`,
      sid: m[2],
      nid: m[3],
    });
  });
  return eps;
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const id = (raw.match(/\/video\/(\d+)\.html/) || [])[1] || raw.replace(/[^\d]/g, '') || raw;
    const html = await fetchHtml(`/video/${id}.html`);
    const $ = cheerio.load(html, { decodeEntities: false });

    const title = decodeHtml(
      text($('.detail-title h1').first().text())
      || text($('h1').first().text())
      || text($('meta[property="og:title"]').attr('content')).replace(/-在线观看.*$/, '')
      || `视频 ${id}`,
    );

    let pic = text($('.detail-pic img').first().attr('src'))
      || text($('meta[property="og:image"]').attr('content'));
    pic = pic ? absUrl(mapCoverHost(pic), HOST) : '';
    pic = await resolveCover(pic);

    // 主角 / 分类 / 状态
    // ⚠️ 主角字段有两种形态：有演员时是 <dd class="txt-ov"><a>徐宇轩</a>…，
    //    没录入时是纯文本「未录入」。两种都要处理，否则 actors 永远是 0。
    const actors = [];
    $('.nyzhuy dd a').each((_, el) => {
      const t = text($(el).text());
      if (t && t !== '未录入' && !actors.includes(t)) actors.push(t);
    });
    if (!actors.length) {
      // 纯文本形态：<dt>主角：</dt><dd class="txt-ov">未录入</dd>
      const raw = text($('.nyzhuy dd').first().text());
      const names = raw
        .split(/[,，、\/|&\s]+/)
        .map((s) => s.trim())
        .filter((s) => s && s !== '未录入' && s !== '未知' && s.length <= 12);
      for (const n of names) if (!actors.includes(n)) actors.push(n);
    }
    const catName = text($('.detail-info dl dd a').first().text());
    let status = '';
    $('.detail-info dl').each((_, el) => {
      const dt = text($(el).find('dt').text());
      if (dt.includes('状态')) status = text($(el).find('dd').text());
    });

    const desc = decodeHtml(text($('.content-info').first().text()));
    const content = [
      desc,
      actors.length ? `主演：${actors.join('、')}` : '',
      catName ? `分类：${catName}` : '',
      status ? `状态：${status}` : '',
    ].filter(Boolean).join('\n');

    const eps = parseEpisodes(html);
    const sources = eps.length
      ? [{ name: '正片', episodes: eps.map((e) => ({ name: e.name, playId: e.playId })) }]
      : [];

    log('info', `detail ${id} title=${title.slice(0, 30)} eps=${eps.length} actors=${actors.length}${actors.length ? `(${actors.slice(0, 3).join('、')})` : '(未录入)'}`);

    return {
      list: [{
        vod_id: id,
        vod_name: title,
        vod_pic: pic,
        vod_content: content,
        vod_actor: actors.join(','),
        vod_remarks: eps.length ? `${eps.length}集` : '',
        vod_play_from: sources.map((s) => s.name).join('$$$'),
        vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$'),
        vod_play_sources: sources,
      }],
    };
  } catch (e) {
    log('error', `detail ${raw} 失败: ${e.message}`);
    return { list: [] };
  }
}

/* ---------------- 播放清单解析（master → media） ---------------- */
/** 从 master 清单（#EXT-X-STREAM-INF）挑出带宽最高的变体 URI（可能是相对路径）。 */
function pickBestVariant(body) {
  const lines = String(body || '').split(/\r?\n/);
  let best = null;
  for (let i = 0; i < lines.length; i++) {
    if (!/^#EXT-X-STREAM-INF/i.test(lines[i].trim())) continue;
    const bw = Number((lines[i].match(/BANDWIDTH=(\d+)/i) || [])[1] || 0);
    let j = i + 1;
    while (j < lines.length && (!lines[j].trim() || lines[j].trim().charAt(0) === '#')) j++;
    const uri = (lines[j] || '').trim();
    if (!uri) continue;
    if (!best || bw >= best.bandwidth) best = { bandwidth: bw, uri };
  }
  return best;
}
/** 若地址是 master 清单（如 index.m3u8），解析成真正的 media 清单（mixed.m3u8）再返回。
 *  相对子 URI 按清单自身目录解析。非 m3u8 / 解析失败 → 原样返回，行为不劣于旧版。
 *  ffzy 系 CDN 偶发节点 RST（同 91短剧 HOST_POOL 教训），取清单带 2 次重试。 */
async function resolveMediaUrl(url) {
  const u = String(url || '').trim();
  if (!/\.m3u8(\?|#|$)/i.test(u)) return u;
  let body = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      body = await fetchHtml(u);
      break;
    } catch (e) {
      if (attempt === 2) {
        log('warn', `play 清单解析失败，保留原地址: ${e.message}`);
        return u;
      }
    }
  }
  try {
    if (!/#EXT-X-STREAM-INF/i.test(body)) return u;   // 已是 media 清单，直接用
    const v = pickBestVariant(body);
    const abs = v ? absUrl(v.uri, u) : '';
    if (!abs) return u;
    log('info', `play master 清单已解析 → ${abs.slice(0, 110)}`);
    return abs;
  } catch (e) {
    log('warn', `play 清单解析失败，保留原地址: ${e.message}`);
    return u;
  }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const playId = String(p.playId || p.url || p.id || '').trim();
  if (!playId) {
    log('warn', 'play 缺少 playId');
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
  // 【重要】ffzy 系 CDN 不支持 OPTIONS 预检（实测 OPTIONS/HEAD 一律 502），
  // 而网页端 hls.js 只要请求带自定义头就会先发预检 → 502 → 一直转圈。
  // 返回空 header 让浏览器发"简单请求"(simple request)，不触发预检，GET 才能正常 200/206。
  const header = {};
  try {
    // 1) 已经是 m3u8/mp4 直链
    if (/^https?:\/\//i.test(playId) && /\.(m3u8|mp4|flv|mkv|ts|webm)(\?|#|$)/i.test(playId)) {
      const directUrl = await resolveMediaUrl(playId);
      log('info', `play 直链 ${directUrl.slice(0, 110)}`);
      return { urls: [{ name: '正片', url: directUrl }], flag: 'default', header, parse: 0, danmaku: '' };
    }
    // 2) 播放页路径 /play/{id}-{sid}-{n}.html → 取 #play-box[data-play]
    const pm = playId.match(/\/play\/(\d+)-(\d+)-(\d+)\.html/);
    const rel = pm ? `/play/${pm[1]}-${pm[2]}-${pm[3]}.html` : null;
    if (rel) {
      const html = await fetchHtml(rel);
      const $ = cheerio.load(html, { decodeEntities: false });
      const box = $('#play-box').first();
      const url = text(box.attr('data-play'));
      const epTitle = text(box.attr('data-title'));
      if (url) {
        const playUrl = await resolveMediaUrl(url);
        log('info', `play ${rel} → ${epTitle || ''} ${playUrl.slice(0, 100)}`);
        return { urls: [{ name: epTitle || '正片', url: playUrl }], flag: 'default', header, parse: 0, danmaku: '' };
      }
      log('warn', `play ${rel} 未取到 data-play`);
      return { urls: [], flag: 'default', header, parse: 1, danmaku: '' };
    }
    // 3) 只给了视频 id → 取第 1 集
    const id = playId.match(/\/video\/(\d+)\.html/);
    const vid = id ? id[1] : (playId.replace(/[^\d]/g, '') || '');
    if (vid) {
      const html = await fetchHtml(`/video/${vid}.html`);
      const eps = parseEpisodes(html);
      if (eps.length) {
        const first = eps[0];
        const phtml = await fetchHtml(first.playId);
        const p$ = cheerio.load(phtml, { decodeEntities: false });
        const url = text(p$('#play-box').first().attr('data-play'));
        if (url) {
          const playUrl = await resolveMediaUrl(url);
          log('info', `play id=${vid} 首集 ${first.name} → ${playUrl.slice(0, 100)}`);
          return { urls: [{ name: first.name, url: playUrl }], flag: 'default', header, parse: 0, danmaku: '' };
        }
      }
      // 兜底：交给宿主嗅探详情页
      const pageUrl = absUrl(`/video/${vid}.html`, HOST);
      log('warn', `play id=${vid} 未取到直链，回退 parse=1`);
      return { urls: [{ name: '页面嗅探', url: pageUrl }], flag: 'default', header: {}, parse: 1, danmaku: '' };
    }
    log('warn', `play 无法识别的 playId: ${playId.slice(0, 60)}`);
    return { urls: [], flag: 'default', header, parse: 1, danmaku: '' };
  } catch (e) {
    log('error', `play ${playId.slice(0, 60)} 失败: ${e.message}`);
    return { urls: [], flag: 'default', header, parse: 1, danmaku: '' };
  }
}
