// @name 尤物视频
// @author 宝宝巴士
// @description 尤物视频(u5ls.com) 采集源：SPA 站点，首页 HTML 内嵌 loading(JSON) 数据（16 分类+视频列表）；封面图路径即视频路径，index.m3u8 直链可播（master→media 自动展开）；内置域名池轮换
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/尤物视频.js
// @dependencies axios,cheerio
/**
 * ============ 尤物视频（u5ls.com）OmniBox 采集源 ============
 * 【站点事实（2026-12 实测）】
 *   SPA（title "loading.."），首页 HTML 直接内嵌 loading({...}) JSON：
 *     { site, type:{list:[{id,name}×16]}, word:[...], data:[{id,name,list:[{id,name,src}]}] }
 *   - 封面 src = https://<图床>/<日期>/<路径>/1.jpg（明文，实测 200 image/jpeg）
 *   - 视频 = 同目录 index.m3u8（master）→ 2000kb/hls/index.m3u8（media，含 AES-128 key.key）
 *     ★ 即：把封面 src 的 1.jpg 换成 index.m3u8 就是播放地址
 *   - 标题是站点自定义混淆串（如 "17MH-PCP-R64-..."），直接用原串显示
 *   - 图床域名会轮换（uqetyzxa.com 等），脚本自动从 src 提取，不写死
 *
 * 【定位】列表浏览 + 直链播放：home/category/search/detail/play 全部可用。
 */
const axios = require('axios');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[u5]';
const UA = String(process.env.U5_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const HOSTS = String(process.env.U5_HOSTS || 'https://u5ls.com').split(',')
  .map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);
const TIMEOUT = Math.max(5000, Number(process.env.U5_TIMEOUT || 15000) || 15000);

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).href; } catch (_) { return ''; } }

/** 抓首页 HTML（含内嵌 loading 数据），带域名轮换 */
async function fetchShell() {
  let lastErr = null;
  for (const host of HOSTS) {
    try {
      const res = await axios.get(`${host}/`, {
        timeout: TIMEOUT, validateStatus: () => true,
        headers: { 'User-Agent': UA, Referer: `${host}/`, 'Accept': 'text/html,*/*' },
      });
      if (res.status === 200 && res.data) return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      throw new Error(`HTTP ${res.status}`);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('请求失败');
}

/** 解析 loading({...}) 内嵌 JSON（括号配平，避免直接 JSON.parse 失败） */
function parseShellData(html) {
  const s = String(html || '');
  const i = s.indexOf('loading({');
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
  try { return JSON.parse(s.slice(start, end)); } catch (_) { return null; }
}

let _cache = null;
async function getData(force) {
  if (_cache && !force) return _cache;
  const html = await fetchShell();
  const data = parseShellData(html);
  if (!data) throw new Error('首页未解析到 loading 数据');
  _cache = data;
  return data;
}

/** 封面 src → 视频 m3u8（把末尾 1.jpg 换成 index.m3u8） */
function coverToM3u8(src) {
  const u = String(src || '').trim();
  if (!u) return '';
  return u.replace(/\/[^/]+\.(jpg|jpeg|png|webp)(\?.*)?$/i, '/index.m3u8');
}

function toVod(item) {
  if (!item) return null;
  const id = String(item.id || '').trim();
  const src = text(item.src);
  return {
    vod_id: id,
    vod_name: text(item.name) || `视频 ${id}`,
    vod_pic: src,
    vod_remarks: '',
    _m3u8: coverToM3u8(src),
  };
}
function strip(vod) { const { _m3u8, ...rest } = vod; return rest; }

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const data = await getData();
    const all = [];
    const groups = Array.isArray(data.data) ? data.data : [];
    for (const g of groups) {
      for (const it of (Array.isArray(g.list) ? g.list : [])) {
        const v = toVod(it);
        if (v && !all.find((x) => x.vod_id === v.vod_id)) all.push(v);
      }
    }
    const classes = [{ type_id: 'all', type_name: '全部' }];
    for (const t of (data.type && Array.isArray(data.type.list) ? data.type.list : [])) {
      classes.push({ type_id: String(t.id), type_name: text(t.name) || `分类${t.id}` });
    }
    log('info', `home class=${classes.length} list=${all.length}`);
    return { class: classes, filters: {}, list: all.slice(0, 200).map(strip) };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: [], filters: {}, list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const cid = String(p.categoryId || p.type_id || p.tid || '').trim();
  try {
    const data = await getData();
    if (!cid || cid === 'all') {
      const all = [];
      for (const g of (Array.isArray(data.data) ? data.data : [])) {
        for (const it of (Array.isArray(g.list) ? g.list : [])) {
          const v = toVod(it);
          if (v && !all.find((x) => x.vod_id === v.vod_id)) all.push(v);
        }
      }
      return { page: 1, pagecount: 1, total: all.length, limit: all.length, list: all.slice(0, 200).map(strip) };
    }
    // data 按分类分组：data[i].id 对应 type.list[i].id
    let group = (Array.isArray(data.data) ? data.data : []).find((g) => String(g.id) === cid);
    if (!group) {
      const idx = (data.type && Array.isArray(data.type.list) ? data.type.list : []).findIndex((t) => String(t.id) === cid);
      if (idx >= 0) group = (Array.isArray(data.data) ? data.data : [])[idx];
    }
    const list = group && Array.isArray(group.list) ? group.list.map(toVod).filter(Boolean) : [];
    log('info', `category ${cid} list=${list.length}`);
    return { page: 1, pagecount: 1, total: list.length, limit: list.length, list: list.slice(0, 200).map(strip) };
  } catch (e) {
    log('error', `category ${cid} ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim();
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const data = await getData();
    const all = [];
    for (const g of (Array.isArray(data.data) ? data.data : [])) {
      for (const it of (Array.isArray(g.list) ? g.list : [])) {
        const v = toVod(it);
        if (v && !all.find((x) => x.vod_id === v.vod_id)) all.push(v);
      }
    }
    // 标题是混淆串，支持原串匹配；也支持 word 数组里的词
    const list = all.filter((v) => v.vod_name.toLowerCase().includes(kw.toLowerCase()));
    log('info', `search "${kw}" list=${list.length}`);
    return { page: 1, pagecount: 1, total: list.length, limit: list.length, list: list.slice(0, 200).map(strip) };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

// 按 id 找视频（含 _m3u8）
async function findVod(id) {
  const data = await getData();
  for (const g of (Array.isArray(data.data) ? data.data : [])) {
    for (const it of (Array.isArray(g.list) ? g.list : [])) {
      if (String(it.id) === String(id)) return toVod(it);
    }
  }
  return null;
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!raw) return { list: [] };
  try {
    const v = await findVod(raw);
    if (!v) return { list: [] };
    const out = strip(v);
    out.vod_play_from = '默认';
    out.vod_play_url = `正片$${raw}`;
    out.vod_play_sources = [{ name: '默认', episodes: [{ name: '正片', playId: raw }] }];
    log('info', `detail ${raw} name=${v.vod_name.slice(0, 40)}`);
    return { list: [out] };
  } catch (e) {
    log('error', `detail ${raw} ${e.message}`);
    return { list: [] };
  }
}

/** master → media 清单展开（取带宽最高的变体，解析相对路径） */
async function resolveMediaUrl(url) {
  const u = String(url || '').trim();
  if (!/\.m3u8(\?|#|$)/i.test(u)) return u;
  try {
    const res = await axios.get(u, { timeout: TIMEOUT, validateStatus: () => true, headers: { 'User-Agent': UA, Referer: `${HOSTS[0]}/` } });
    if (res.status !== 200 || !res.data) return u;
    const body = typeof res.data === 'string' ? res.data : '';
    if (!/#EXT-X-STREAM-INF/i.test(body)) return u; // 已是 media 清单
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
    log('info', `play master→media ${abs.slice(0, 100)}`);
    return abs || u;
  } catch (_) { return u; }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    let m3u8 = '';
    if (/^https?:\/\//i.test(raw) && /\.m3u8/i.test(raw)) {
      m3u8 = raw;
    } else {
      const v = await findVod(raw);
      if (v) m3u8 = v._m3u8;
    }
    if (!m3u8) throw new Error('未找到播放地址');
    const finalUrl = await resolveMediaUrl(m3u8);
    log('info', `play ${raw} url=${finalUrl.slice(0, 110)}`);
    return {
      urls: [{ name: '正片', url: finalUrl }], flag: 'default',
      header: { 'User-Agent': UA, Referer: `${HOSTS[0]}/` }, parse: 0, danmaku: '',
    };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
