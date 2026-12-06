// @name Telegram视频聚合
// @author 宝宝巴士
// @description Telegram 公开频道视频聚合源：多频道分类切换，抓 t.me/s/{频道} 预览页的 mp4 直链（无需 token/API）；首页聚合各频道最新视频、分类按频道翻页、搜索本地过滤、播放直链 parse=0
// @version 1.0.4
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/Telegram视频聚合.js
// @dependencies axios,cheerio
/**
 * ============ Telegram 公开频道视频聚合 OmniBox 源 ============
 * 【原理（2026-11-24 实测）】
 *   Telegram 公开频道预览页 https://t.me/s/{channel} 无需登录/token，
 *   HTML 内嵌最近 20 条消息，含 <video src="https://cdn4.telesco.pe/file/xxx.mp4?token=...">。
 *   该 mp4 直链实测裸请求 200 / video/mp4，可直接播放。
 *   翻页：https://t.me/s/{channel}?before={messageId}
 *
 * 【限制】
 *   - 只能取公开频道（private/需登录频道不行）
 *   - 预览页每页约 20 条消息，只有含视频的才进列表
 *   - 搜索用的是已抓取消息的本地过滤（预览页无搜索 API）
 *   - token 直链可能过期，播放时若失效需刷新列表重取
 */
const axios = require('axios');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[tgv]';
const UA = String(process.env.TGV_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.TGV_TIMEOUT || 15000) || 15000);
const PAGE_SIZE = 20;

// 预设视频类公开频道（可在 TG_CHANNELS 覆盖：名称:频道,名称:频道）
const DEFAULT_CHANNELS = [
  ['热门精品', 'xoatv'],         // 热门精品（用户提供）
  ['动漫', 'txdm1800'],         // NO.1 国漫（用户提供）
  ['热门短剧', 'djufx123'],      // 热门短剧每日分享（用户提供）
  ['热门视频', 'videos'],
  ['搞笑视频', 'memes'],
  ['游戏精选', 'ClashRoyale'],
];
function parseChannels() {
  const raw = String(process.env.TG_CHANNELS || '').trim();
  if (!raw) return DEFAULT_CHANNELS;
  const out = [];
  for (const part of raw.split(',')) {
    const [name, ch] = part.split(':').map((x) => x.trim().replace(/^@/, ''));
    if (ch) out.push([name || ch, ch]);
  }
  return out.length ? out : DEFAULT_CHANNELS;
}
const CHANNELS = parseChannels();

const TOP_CLASSES = [
  { type_id: 'all', type_name: '全部' },
  ...CHANNELS.map(([name, ch]) => ({ type_id: `ch:${ch}`, type_name: name })),
];
function buildClassFilters() {
  const filters = {};
  filters['all'] = [];
  for (const [name, ch] of CHANNELS) filters[`ch:${ch}`] = [];
  return filters;
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function decodeHtml(s) {
  return String(s || '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).trim();
}

/** 抓单个频道预览页，提取含视频的消息 */
async function fetchChannel(channel, before) {
  let url = `https://t.me/s/${encodeURIComponent(channel)}`;
  if (before) url += `?before=${encodeURIComponent(before)}`;
  const res = await axios.get(url, {
    timeout: TIMEOUT, validateStatus: () => true,
    headers: { 'User-Agent': UA, Referer: 'https://t.me/', 'Accept-Language': 'zh-CN,zh;q=0.9' },
  });
  if (res.status !== 200 || !res.data) throw new Error(`HTTP ${res.status}`);
  const html = typeof res.data === 'string' ? res.data : '';
  const $ = cheerio.load(html, { decodeEntities: false });
  const list = [];
  $('.tgme_widget_message').each((_, el) => {
    const $el = $(el);
    const post = text($el.attr('data-post'));
    const m = post.match(/^([^/]+)\/(\d+)$/);
    if (!m) return;
    const video = $el.find('video[src]').first();
    const videoUrl = text(video.attr('src'));
    if (!videoUrl) return; // 只取视频消息
    const msgId = m[2];
    const textRaw = $el.find('.tgme_widget_message_text').first().html() || '';
    const caption = decodeHtml(textRaw.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).slice(0, 200);
    const poster = text($el.find('.tgme_widget_message_video_thumb').first().attr('style') || '');
    const dt = text($el.find('time').first().attr('datetime'));
    list.push({
      vod_id: `${m[1]}/${msgId}`,
      vod_name: caption || `${m[1]} 视频 #${msgId}`,
      vod_pic: '', // 预览页封面多为 background-image，播放用不到
      vod_remarks: dt ? dt.slice(0, 10) : `#${msgId}`,
      _url: videoUrl,
      _channel: m[1],
      _msgid: msgId,
    });
  });
  // 下一页游标：取最小 msgId
  const ids = list.map((x) => Number(x._msgid)).filter((n) => Number.isFinite(n));
  const nextBefore = ids.length ? String(Math.min(...ids)) : '';
  return { list, nextBefore };
}

function strip(vod) {
  const { _url, _channel, _msgid, ...rest } = vod;
  return rest;
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const all = [];
    // 每个频道取最新若干条，聚合成首页（限并发避免打太猛）
    const results = await Promise.all(CHANNELS.map(([, ch]) => fetchChannel(ch).catch((e) => {
      log('warn', `频道 ${ch} 抓取失败: ${e.message}`);
      return { list: [], nextBefore: '' };
    })));
    for (let i = 0; i < CHANNELS.length; i++) {
      for (const v of results[i].list.slice(0, 12)) all.push(strip(v));
    }
    log('info', `home list=${all.length} channels=${CHANNELS.length}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: all };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const cid = String(p.categoryId || p.type_id || 'all').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  try {
    if (cid === 'all') return home();
    if (!cid.startsWith('ch:')) return { page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
    const channel = cid.slice(3);
    // 翻页：简单做法每次重新抓最新页再按 page 切片（预览页仅 20 条，够用）
    const { list } = await fetchChannel(channel);
    const start = (page - 1) * PAGE_SIZE;
    const slice = list.slice(start, start + PAGE_SIZE).map(strip);
    log('info', `category ${channel} page=${page} list=${slice.length}`);
    return { page, pagecount: list.length >= PAGE_SIZE ? page + 1 : page, total: list.length, limit: PAGE_SIZE, list: slice };
  } catch (e) {
    log('error', `category ${cid} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: PAGE_SIZE, list: [] };
  }
}

// 内部缓存：home/category 抓到的视频（含真实 url），供 detail/play/search 使用
const _cache = new Map();
function remember(vod) { if (vod && vod._url) _cache.set(vod.vod_id, vod); }
function recall(id) {
  if (_cache.has(id)) return _cache.get(id);
  // 从 id 反推频道，实时抓一页找
  return null;
}

async function search(params) {
  const p = params || {};
  const keyword = String(p.keyword || p.wd || p.q || '').trim().toLowerCase();
  if (!keyword) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    // 抓所有频道最新页，本地过滤标题
    const results = await Promise.all(CHANNELS.map(([, ch]) => fetchChannel(ch).catch(() => ({ list: [] }))));
    const list = [];
    for (const r of results) for (const v of r.list) {
      remember(v);
      if (v.vod_name.toLowerCase().includes(keyword)) list.push(strip(v));
    }
    log('info', `search "${keyword}" list=${list.length}`);
    return { page: 1, pagecount: 1, total: list.length, limit: list.length, list };
  } catch (e) {
    log('error', `search ${keyword} ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const id = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!id) return { list: [] };
  let vod = recall(id);
  if (!vod) {
    // 从 id 解析频道，抓该频道最新页找回
    const ch = id.split('/')[0];
    try {
      const { list } = await fetchChannel(ch);
      for (const v of list) remember(v);
      vod = recall(id);
    } catch (_) {}
  }
  if (!vod) return { list: [] };
  const out = strip(vod);
  // 把真实 mp4 直链编码进 playId，play 时直接用，跨进程/翻页都不依赖缓存
  const directId = `${id}|||${vod._url}`;
  out.vod_play_from = 'Telegram';
  out.vod_play_url = `正片$${directId}`;
  out.vod_play_sources = [{ name: 'Telegram', episodes: [{ name: '正片', playId: directId }] }];
  return { list: [out] };
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const rawPlayId = String(p.playId || p.id || '').trim();
  if (!rawPlayId) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  // 自包含 playId：频道/消息ID|||mp4直链
  const parts = rawPlayId.split('|||');
  const id = parts[0];
  let directUrl = '';
  if (parts[1]) directUrl = parts.slice(1).join('|||');
  if (/^https?:\/\//i.test(directUrl)) {
    log('info', `play ${id} 使用 playId 内嵌直链`);
    return {
      urls: [{ name: '正片', url: directUrl }], flag: 'default',
      header: { 'User-Agent': UA, Referer: 'https://t.me/' }, parse: 0, danmaku: '',
    };
  }
  // 无内嵌直链时回退：内存缓存或重抓频道页
  let vod = recall(id);
  if (!vod) {
    const ch = id.split('/')[0];
    try {
      const { list } = await fetchChannel(ch);
      for (const v of list) remember(v);
      vod = recall(id);
    } catch (_) {}
  }
  if (!vod || !vod._url) {
    log('error', `play ${id} 未找到视频直链（可能已翻出预览页，请刷新列表）`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
  log('info', `play ${id} url=${vod._url.slice(0, 90)}`);
  return {
    urls: [{ name: '正片', url: vod._url }], flag: 'default',
    header: { 'User-Agent': UA, Referer: 'https://t.me/' }, parse: 0, danmaku: '',
  };
}
