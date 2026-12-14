// @name 爱妃视频
// @version 1.0.0
// @author omnibox-spider
// @description 爱妃视频（sttjg.com 入口）采集源：SHH-MC3 混淆壳站，全站内容在 loading({json}) 里，分类/片名/标题为 base32(parseInt(x,32)) 编码；播放地址=反转+base64+decodeURIComponent 解出 m3u8 直链（AES-128）；16 个分类、时间/日周月总榜排序、关键词搜索、单片无分集；封面明文直出
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/爱妃视频.js
// @dependencies -

/**
 * ============ 爱妃视频（入口 sttjg.com）OmniBox 采集源 ============
 *
 * 【站点事实（2026-12-15 实测）】
 *  1) sttjg.com 是一个"壳站"：所有页面都返回同一个骨架 HTML
 *     <script src="/addr/show.js"></script>
 *     <script src="/template/motion/static/js/loading.min.js"></script>
 *     <script>loading({ ...JSON... });</script>
 *     真正内容在这个 JSON 里；无浏览器 UA 直接 502，带 UA 正常 200。
 *     页面标题恒为 "loading.."，document.title 由 JS 在 DOMContentLoaded 里改。
 *  2) 全站文本（site.name/site.title/type.list[].name/word[]/data.list[].name/
 *     data.play.name）都是 base32 混淆，还原方式与官方 loading.min.js 完全一致：
 *       String(s).replace(/([A-z\d]+)-?/g, (m,t) => String.fromCodePoint(parseInt(t,32)))
 *     即每个汉字/字符被编码成 base32 数字，用 "-" 分隔。数字 id / URL / 其它字段
 *     不混淆，绝不能对它们调用解码。
 *  3) 路由（来自 loading.min.js 的 i={type:"/type/",search:"/search/",play:"/play/"}）：
 *       首页      /                          mid=index，data=[{id,name,list:[8]},...]
 *       分类      /type/{tid}.html           mid=type，data={id,name,list:[16],paging,sort}
 *       分类分页  /type/{tid}-{page}.html
 *       分类排序  /type/{sort}/{tid}.html     sort ∈ time|day|week|month|hits（time 无路径段）
 *       搜索      /search/{kw}.html           mid=search，kw 需 encodeURIComponent
 *       搜索分页  /search/{kw}-{page}.html
 *       详情/播放 /video/{id}.html 或 /play/{id}.html  mid=play，data.play={id,name,url}
 *     实测 /type/1.html 返回 paging={page:1,count:16}，sort=time；
 *     /type/day/1-2.html 可正常取日榜第2页；搜索中文/分页均可用。
 *  4) 【播放·核心】data.play.url 不是直链，是混淆串。官方 default.min.js：
 *       new DPlayer({ video:{ type:"hls", url:decodeURIComponent(atob(e.split("").reverse().join(""))) } })
 *     即：先字符串反转 → base64 解码 → decodeURIComponent。
 *     实测 4U3Mt5Cel... → https://api-pstatp.com/naixx/20260515/WKGPLuDP/index.m3u8
 *     m3u8 HTTP 200（AES-128 加密，#EXT-X-KEY 指向 vostrely.com 的 key），分片可播。
 *     这是单片站：每个 id 一个视频，详情 data.list 是"猜你喜欢"推荐（其它 id），非分集。
 *  5) 封面：列表项 {id,name,src}，src 为明文图（如 guzwiayz.com/20260515/WKGPLuDP/1.jpg），
 *     HTTP 200 / application/octet-stream / 约 300KB，无防盗链，直接返回 URL。
 *     详情页 data.play 无封面字段；detail() 优先用推荐列表里同 id 项的 src，找不到留空
 *     （宿主通常会保留列表卡片传入的封面）。
 *  6) /addr/show.js 里 there.links/big/small 是站外广告/博彩跳转，与本源无关，
 *     脚本不读取、不动态发现域名；固定使用 STTJG_HOST（默认 sttjg.com）。
 *
 * 【环境变量】
 *   STTJG_HOST     主站，默认 https://sttjg.com
 *   STTJG_UA       自定义 User-Agent（必须像浏览器，否则 502）
 *   STTJG_TIMEOUT  请求超时毫秒，默认 25000
 *   STTJG_SORT     分类/搜索默认排序，默认 time（可 day/week/month/hits）
 * ============================================================================
 */

'use strict';

let OmniBox;
let HAS_SDK = false;
try {
  OmniBox = require('omnibox_sdk');
  HAS_SDK = !!(OmniBox && typeof OmniBox.log === 'function');
} catch (_) {
  OmniBox = {};
}
let runner;
try { runner = require('spider_runner'); } catch (_) { runner = { run() {} }; }

const http = require('http');
const https = require('https');
const zlib = require('zlib');

const PREFIX = '[aifei]';
const ENV = 'STTJG';
const HOST = String(process.env[`${ENV}_HOST`] || 'https://sttjg.com').replace(/\/+$/, '');
const UA = String(process.env[`${ENV}_UA`] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const TIMEOUT = Math.max(3000, Number(process.env[`${ENV}_TIMEOUT`]) || 25000);
const DEFAULT_SORT = String(process.env[`${ENV}_SORT`] || 'time');

function log(level, message) {
  const line = `${PREFIX}[${level}] ${message}`;
  try {
    if (HAS_SDK && typeof OmniBox.log === 'function') {
      const p = OmniBox.log(level, line);
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return;
    }
  } catch (_) {}
  try { process.stderr.write(`${line}\n`); } catch (_) {}
}

/* ---------------- base32 混淆还原 ---------------- */
// 与官方 loading.min.js 完全一致：/([A-z\d]+)-?/g + parseInt(t,32) + fromCodePoint
function b32Decode(text) {
  if (text === null || text === undefined) return '';
  return String(text).replace(/([A-z\d]+)-?/g, (m, t) => {
    try {
      const n = parseInt(t, 32);
      if (!Number.isNaN(n) && n >= 0 && n <= 0x10ffff) return String.fromCodePoint(n);
    } catch (_) {}
    return m;
  });
}

/* ---------------- 播放地址解密 ---------------- */
function decodePlayUrl(raw) {
  if (!raw) return '';
  try {
    const reversed = String(raw).split('').reverse().join('');
    // Node 无 atob 时 Buffer.from(...,'base64').toString('binary') 等价
    const rawBytes = Buffer.from(reversed, 'base64').toString('binary');
    return decodeURIComponent(rawBytes);
  } catch (e) {
    log('warn', `播放串解码失败: ${e.message}`);
    return '';
  }
}

/* ---------------- HTTP 请求（原生 https，零依赖） ---------------- */
function requestOnce(url, redirectLeft) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error(`bad url ${url}`)); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,*/*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Accept-Encoding': 'identity',
        'Referer': `${HOST}/`,
      },
      timeout: TIMEOUT,
    }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location && redirectLeft > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return requestOnce(next, redirectLeft - 1).then(resolve, reject);
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try {
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          if (enc === 'gzip') buf = zlib.gunzipSync(buf);
          else if (enc === 'deflate') buf = zlib.inflateSync(buf);
        } catch (_) {}
        resolve({ code, body: buf.toString('utf8'), headers: res.headers });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function fetchHtml(path) {
  const url = /^https?:\/\//i.test(path) ? path : `${HOST}${path.startsWith('/') ? '' : '/'}${path}`;
  let lastErr;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await requestOnce(url, 4);
      if (r.code !== 200) throw new Error(`HTTP ${r.code}`);
      if (!r.body || r.body.indexOf('loading(') < 0) throw new Error('响应不是 loading 壳页');
      return r.body;
    } catch (e) {
      lastErr = e;
      if (i === 0) await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw lastErr || new Error('请求失败');
}

/* ---------------- 壳页 JSON 解析 ---------------- */
function parseShell(html) {
  const m = String(html).match(/loading\((\{[\s\S]*\})\)\s*;/);
  if (!m) throw new Error('未找到 loading({...}) 数据');
  try { return JSON.parse(m[1]); } catch (e) { throw new Error(`loading JSON 解析失败: ${e.message}`); }
}

function normItem(it) {
  return {
    vod_id: String(it.id),
    vod_name: b32Decode(it.name),
    vod_pic: String(it.src || ''),
    vod_remarks: '正片',
    vod_tag: 'video',
  };
}

function pageResult(list, page, pagecount) {
  return { page, pagecount, total: pagecount * 16, limit: 16, list };
}
function emptyPage(page) {
  return { page: Math.max(1, Number(page) || 1), pagecount: 0, total: 0, limit: 0, list: [] };
}

/* ---------------- 五方法 ---------------- */
async function home(params, context) {
  try {
    log('info', `[home] from=${(context && context.from) || 'web'} HOST=${HOST}`);
    const shell = parseShell(await fetchHtml('/'));
    const cats = (shell.type && shell.type.list) || [];
    const classList = cats.map((c) => ({ type_id: String(c.id), type_name: b32Decode(c.name) }));
    const filters = {};
    for (const c of classList) {
      filters[c.type_id] = [{
        key: 'sort', name: '排序', init: DEFAULT_SORT,
        value: [
          { name: '最新', value: 'time' }, { name: '日榜', value: 'day' },
          { name: '周榜', value: 'week' }, { name: '月榜', value: 'month' },
          { name: '总榜', value: 'hits' },
        ],
      }];
    }
    const seen = new Set();
    const list = [];
    if (Array.isArray(shell.data)) {
      for (const group of shell.data) {
        for (const it of (group.list || [])) {
          const id = String(it.id);
          if (seen.has(id)) continue;
          seen.add(id);
          list.push(normItem(it));
        }
      }
    }
    log('info', `[home] 返回分类=${classList.length}, 推荐=${list.length}`);
    return { class: classList, filters, list };
  } catch (e) {
    log('error', `[home] 失败: ${e.message}`);
    return { class: [], filters: {}, list: [] };
  }
}

function buildCategoryPath(typeId, page, sort) {
  const tid = String(typeId || '1').replace(/[^\d]/g, '') || '1';
  const s = ['day', 'week', 'month', 'hits'].indexOf(sort) >= 0 ? sort : 'time';
  const prefix = s === 'time' ? '' : `${s}/`;
  const suffix = Number(page) > 1 ? `-${Number(page)}` : '';
  return `/type/${prefix}${tid}${suffix}.html`;
}

async function category(params, context) {
  const p = params || {};
  const page = Math.max(1, Number(p.page || 1) || 1);
  const typeId = p.categoryId || p.type_id || p.tid || '1';
  const src = (p.filters || p.extend || p.ext || p.filter) || {};
  const sort = String(src.sort || p.sort || DEFAULT_SORT || 'time');
  const path = buildCategoryPath(typeId, page, sort);
  try {
    log('info', `[category] typeId=${typeId} sort=${sort} page=${page} path=${path} from=${(context && context.from) || 'web'}`);
    const shell = parseShell(await fetchHtml(path));
    const data = shell.data || {};
    const list = (data.list || []).map(normItem);
    const pagecount = Math.max(1, Number((data.paging || {}).count) || 1);
    log('info', `[category] 返回 list=${list.length}, pagecount=${pagecount}`);
    return pageResult(list, page, pagecount);
  } catch (e) {
    log('error', `[category] ${path} 失败: ${e.message}`);
    return emptyPage(page);
  }
}

async function search(params, context) {
  const p = params || {};
  const page = Math.max(1, Number(p.page || 1) || 1);
  const keyword = String(p.keyword || p.kw || p.searchKey || '').trim();
  const src = (p.filters || p.extend || p.ext || p.filter) || {};
  const sort = String(src.sort || p.sort || DEFAULT_SORT || 'time');
  if (!keyword) {
    log('warn', '[search] 关键词为空');
    return emptyPage(page);
  }
  const enc = encodeURIComponent(keyword);
  const s = ['day', 'week', 'month', 'hits'].indexOf(sort) >= 0 ? sort : 'time';
  const prefix = s === 'time' ? '' : `${s}/`;
  const suffix = Number(page) > 1 ? `-${Number(page)}` : '';
  const path = `/search/${prefix}${enc}${suffix}.html`;
  try {
    log('info', `[search] keyword=${keyword} sort=${sort} page=${page} from=${(context && context.from) || 'web'}`);
    const shell = parseShell(await fetchHtml(path));
    const data = shell.data || {};
    const list = (data.list || []).map(normItem);
    const pagecount = Math.max(1, Number((data.paging || {}).count) || 1);
    log('info', `[search] 返回 list=${list.length}, pagecount=${pagecount}`);
    return pageResult(list, page, pagecount);
  } catch (e) {
    log('error', `[search] ${path} 失败: ${e.message}`);
    return emptyPage(page);
  }
}

function normalizeId(raw) {
  return String(raw || '').replace(/^.*?(\d+).*$/, '$1').trim();
}

/**
 * 详情页 data.play 无封面字段，但播放地址与封面共享同一路径：
 *   播放 https://api-pstatp.com/naixx/20260515/WKGPLuDP/index.m3u8
 *   封面 https://guzwiayz.com/20260515/WKGPLuDP/1.jpg
 * 因此用播放地址里的 {日期}/{hash} 拼封面；图床域名取同页推荐项 src 的 host，
 * 没有推荐项时回退默认图床域。
 */
function deriveCoverFromPlay(playUrl, sampleSrc) {
  const m = String(playUrl || '').match(/\/(\d{8})\/([A-Za-z0-9]+)\//);
  if (!m) return '';
  let host = 'guzwiayz.com';
  try { if (sampleSrc) host = new URL(sampleSrc).host; } catch (_) {}
  return `https://${host}/${m[1]}/${m[2]}/1.jpg`;
}

async function detail(params, context) {
  const p = params || {};
  const id = normalizeId(p.videoId || p.vod_id || p.id);
  if (!id) {
    log('warn', '[detail] videoId 为空');
    return { list: [] };
  }
  try {
    const path = `/video/${id}.html`;
    log('info', `[detail] id=${id} from=${(context && context.from) || 'web'}`);
    const shell = parseShell(await fetchHtml(path));
    const data = shell.data || {};
    const play = data.play || {};
    const title = b32Decode(play.name) || b32Decode(shell.site && shell.site.title).replace(/_爱妃视频.*$/, '') || `爱妃视频 ${id}`;
    // 详情 data.play 自身没有封面：①推荐列表里同 id 项 ②由播放地址路径推导 ③留空（宿主继承列表卡片封面）
    const recList = (data.list || []);
    let pic = '';
    const rec = recList.find((x) => String(x.id) === id);
    if (rec) pic = String(rec.src || '');
    if (!pic) {
      const sampleSrc = (recList[0] && recList[0].src) || '';
      pic = deriveCoverFromPlay(decodePlayUrl(play.url), sampleSrc);
    }
    const episodes = [{ name: '正片', playId: id }];
    const sources = [{ name: '爱妃视频', episodes }];
    log('info', `[detail] title=${title.slice(0, 40)}, 线路=${sources.length}, 封面=${pic ? pic : '无(依赖列表继承)'}`);
    return {
      list: [{
        vod_id: id,
        vod_name: title,
        vod_pic: pic,
        vod_content: title,
        vod_remarks: '正片',
        vod_tag: 'video',
        vod_play_sources: sources,
        vod_play_from: sources.map((s) => s.name).join('$$$'),
        vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$'),
      }],
    };
  } catch (e) {
    log('error', `[detail] ${id} 失败: ${e.message}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const p = params || {};
  const raw = String(p.playId || p.play_id || p.ids || p.url || '').trim();
  const flag = String(p.flag || '爱妃视频');
  const header = { 'User-Agent': UA, 'Referer': `${HOST}/`, 'Accept': '*/*' };
  log('info', `[play] playId=${raw.slice(0, 100)} flag=${flag} from=${(context && context.from) || 'web'}`);
  try {
    if (!raw) throw new Error('playId 为空');
    let url = '';
    if (/^https?:\/\//i.test(raw) && /\.(m3u8|mp4|flv|ts|mkv|webm)(\?|#|$)/i.test(raw)) {
      url = raw; // 已是媒体直链
      log('info', '[play] 命中媒体直链透传');
    } else if (/^https?:\/\//i.test(raw)) {
      // 网页 URL：抓壳页取 data.play.url
      const shell = parseShell(await fetchHtml(raw));
      url = decodePlayUrl((shell.data && shell.data.play && shell.data.play.url) || '');
    } else if (/^[A-Za-z0-9+/=]{30,}$/.test(raw) && !/^\d+$/.test(raw)) {
      // 疑似已混淆播放串
      url = decodePlayUrl(raw);
    } else {
      const id = normalizeId(raw);
      if (!id) throw new Error('无法解析视频 id');
      const shell = parseShell(await fetchHtml(`/video/${id}.html`));
      url = decodePlayUrl((shell.data && shell.data.play && shell.data.play.url) || '');
    }
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('未解出有效播放地址');
    log('info', `[play] 解密 → ${url.slice(0, 120)}`);
    return { urls: [{ name: '正片', url }], flag, header, parse: 0, danmaku: '' };
  } catch (e) {
    log('error', `[play] ${raw.slice(0, 60)} 失败: ${e.message}`);
    return { urls: [], flag, header, parse: 1, danmaku: '' };
  }
}

module.exports = { home, category, detail, search, play };
if (runner && typeof runner.run === 'function') {
  try { runner.run(module.exports); } catch (_) {}
}
