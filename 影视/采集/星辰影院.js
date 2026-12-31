// @name 星辰影院
// @author OmniBox
// @description 星辰影院在线影视采集（自动适配官方最新域名）
// @dependencies: axios, cheerio
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/星辰影院.js

const axios = require('axios');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const HOST_POOL = [
  process.env.SITE_HOST || process.env.XCYY_HOST || '',
  'https://www.ixcyy1.com',
  'https://www.xcyycn.com',
].filter(Boolean);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const CLASS_LIST = [
  { type_id: '1', type_name: '电影' },
  { type_id: '2', type_name: '电视剧' },
  { type_id: '3', type_name: '综艺' },
  { type_id: '4', type_name: '动漫' },
  { type_id: '5', type_name: '短剧' },
];

const http = axios.create({
  timeout: 15000,
  maxRedirects: 5,
  validateStatus: (s) => s >= 200 && s < 400,
});

let activeHost = HOST_POOL[0].replace(/\/$/, '');
let lastGoodHost = '';

function log(level, msg) {
  try { OmniBox.log(level, `[星辰影院] ${msg}`); } catch (_) {}
}

function absUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const base = (lastGoodHost || activeHost).replace(/\/$/, '');
  if (s.startsWith('//')) return 'https:' + s;
  return s.startsWith('/') ? base + s : base + '/' + s;
}

async function fetchHtml(pathOrUrl) {
  const isAbs = /^https?:\/\//i.test(pathOrUrl);
  const bases = isAbs ? [''] : [lastGoodHost, activeHost, ...HOST_POOL].filter(Boolean);
  const tried = new Set();
  for (const b of bases) {
    const cleanB = b.replace(/\/$/, '');
    if (tried.has(cleanB)) continue;
    tried.add(cleanB);
    const url = isAbs ? pathOrUrl : cleanB + pathOrUrl;
    try {
      const res = await http.get(url, {
        headers: { 'User-Agent': UA, Referer: (cleanB || activeHost) + '/', Accept: 'text/html,application/xhtml+xml' },
      });
      const html = String(res.data || '');
      if (html.length > 500 && !/Just a moment|Attention Required/i.test(html)) {
        const finalUrl = (res.request && (res.request.res && res.request.res.responseUrl || res.request.responseURL)) || url;
        try {
          const fu = new URL(finalUrl);
          if (/ixcyy|xcyycn/i.test(fu.hostname)) { activeHost = fu.origin; lastGoodHost = fu.origin; }
        } catch (_) {}
        return { html, url: finalUrl };
      }
      throw new Error(`HTTP ${res.status} 内容异常`);
    } catch (e) {
      log('warn', `请求失败 ${url}: ${e.message}`);
    }
  }
  throw new Error(`无法获取页面: ${pathOrUrl}`);
}

function parsePageCount($) {
  const t = $('.page-tip, .page-info, .page-num, body').text();
  const m = String(t).match(/当前\s*(\d+)\s*\/\s*(\d+)\s*页/) || String(t).match(/\/\s*(\d+)\s*页/);
  if (m) return Number(m[m.length - 1]) || 1;
  let maxPg = 1;
  $('a[href*="/vs/"], a[href*="/page/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const mm = href.match(/-(\d+)---\.html/) || href.match(/\/page\/(\d+)\.html/);
    if (mm) maxPg = Math.max(maxPg, Number(mm[1]));
  });
  return maxPg || 1;
}

function parseCards($) {
  const out = [];
  const seen = new Set();
  $('div.public-list-box').each((_, el) => {
    const box = $(el);
    const a = box.find('a.time-title[href*="/d-"], a[href*="/d-"]').first();
    const href = a.attr('href') || '';
    const m = href.match(/\/d-(\d+)\.html/);
    if (!m) return;
    const id = m[1];
    if (seen.has(id)) return;
    seen.add(id);
    const title = (a.attr('title') || a.text() || '').trim();
    const img = box.find('img').first();
    const pic = img.attr('data-src') || img.attr('data-original') || img.attr('src') || '';
    const remarks = (box.find('.public-list-prb').first().text() || '').trim();
    if (title) {
      out.push({
        vod_id: id,
        vod_name: title,
        vod_pic: pic && !/img-bj/i.test(pic) ? absUrl(pic) : '',
        vod_remarks: remarks,
      });
    }
  });
  return out;
}

async function home() {
  try {
    const { html } = await fetchHtml('/');
    const $ = cheerio.load(html);
    const list = parseCards($);
    return { class: CLASS_LIST, list, filters: {} };
  } catch (e) {
    log('error', `home 失败: ${e.message}`);
    return { class: CLASS_LIST, list: [], filters: {} };
  }
}

async function category(params) {
  const categoryId = String(params.categoryId || params.t || '1').replace(/\D/g, '') || '1';
  const page = Number(params.page || 1) || 1;
  try {
    const url = `/vs/${categoryId}--------${page}---.html`;
    const { html } = await fetchHtml(url);
    const $ = cheerio.load(html);
    const list = parseCards($);
    const pagecount = parsePageCount($);
    return { page, pagecount, total: list.length * pagecount, list };
  } catch (e) {
    log('error', `category 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function search(params) {
  const keyword = String(params.keyword || params.wd || '').trim();
  const page = Number(params.page || 1) || 1;
  if (!keyword) return { page, pagecount: 0, total: 0, list: [] };
  try {
    const path = page <= 1
      ? `/s${encodeURIComponent(keyword)}.html`
      : `/s${encodeURIComponent(keyword)}/page/${page}.html`;
    const { html } = await fetchHtml(path);
    const $ = cheerio.load(html);
    const out = [];
    const seen = new Set();
    $('div.search-box').each((_, el) => {
      const box = $(el);
      const a = box.find('a.public-list-exp[href*="/d-"], a[href*="/d-"]').first();
      const href = a.attr('href') || '';
      const m = href.match(/\/d-(\d+)\.html/);
      if (!m || seen.has(m[1])) return;
      seen.add(m[1]);
      const title = (box.find('.thumb-txt').first().text() || a.attr('title') || a.text() || '').trim();
      const img = box.find('img').first();
      let pic = img.attr('data-src') || img.attr('src') || '';
      if (!pic) {
        const st = box.find('.cover').first().attr('style') || '';
        const um = st.match(/url\(['"]?([^'")]+)/);
        if (um) pic = um[1];
      }
      const remarks = (box.find('.public-list-prb').first().text() || '').trim();
      if (title) out.push({ vod_id: m[1], vod_name: title, vod_pic: pic ? absUrl(pic) : '', vod_remarks: remarks });
    });
    const pc = parsePageCount($);
    const nextExists = new RegExp(`/page/${page + 1}\\.html`).test(html);
    return { page, pagecount: pc > page || nextExists ? Math.max(pc, page + 1) : page, total: out.length, list: out };
  } catch (e) {
    log('error', `search 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function detail(params) {
  const rawId = String(params.videoId || params.vod_id || params.id || '').trim();
  const m = rawId.match(/(\d+)/);
  if (!m) return { list: [] };
  const vid = m[1];
  try {
    const { html } = await fetchHtml(`/d-${vid}.html`);
    const $ = cheerio.load(html);
    const name = ($('h3.slide-info-title').first().text() || $('h1').first().text() || '').trim();
    const img = $('div.detail-pic img, .detail-pic img').first();
    const pic = img.attr('data-src') || img.attr('src') || '';
    let content = $('.detail-content, .slide-info-introduction, .blurb').first().text().replace(/\s+/g, ' ').trim();
    if (!content) content = $('meta[name="description"]').attr('content') || '';
    let actor = '', director = '', year = '', area = '';
    $('.slide-info, li').each((_, el) => {
      const t = $(el).text().replace(/\s+/g, ' ').trim();
      if (/^导演\s*[:：]/.test(t) && !director) director = t.replace(/^导演\s*[:：]\s*/, '');
      if (/^主演\s*[:：]/.test(t) && !actor) actor = t.replace(/^主演\s*[:：]\s*/, '');
      if (/^演员\s*[:：]/.test(t) && !actor) actor = t.replace(/^演员\s*[:：]\s*/, '');
      if (/年份\s*[:：]/.test(t) && !year) { const ym = t.match(/(\d{4})/); if (ym) year = ym[1]; }
      if (/地区\s*[:：]/.test(t) && !area) area = t.replace(/.*?地区\s*[:：]\s*/, '').slice(0, 20);
    });

    const tabs = $('.anthology-tab .swiper-slide').map((_, el) => $(el).text().trim()).get();
    const boxes = $('div.anthology-list-box').toArray();
    const sources = [];
    const lineCount = Math.max(tabs.length, boxes.length);
    for (let i = 0; i < lineCount; i++) {
      const $box = boxes[i] ? $(boxes[i]) : $(`.anthology-list-box:eq(${i})`);
      const eps = [];
      $box.find('ul.anthology-list-play li a, a[href*="/p/"]').each((_, a) => {
        const href = $(a).attr('href') || '';
        if (!/\/p\//.test(href)) return;
        const epName = ($(a).text() || '').trim() || `第${eps.length + 1}集`;
        eps.push({ name: epName, playId: absUrl(href) });
      });
      if (eps.length) sources.push({ name: tabs[i] || `线路${i + 1}`, episodes: eps });
    }

    // 兼容老字段
    const vodPlayFrom = sources.map(s => s.name).join('$$$');
    const vodPlayUrl = sources.map(s => s.episodes.map(e => `${e.name}$${e.playId}`).join('#')).join('$$$');

    return {
      list: [{
        vod_id: vid,
        vod_name: name,
        vod_pic: pic ? absUrl(pic) : '',
        vod_year: year,
        vod_area: area,
        vod_actor: actor,
        vod_director: director,
        vod_content: content.slice(0, 500),
        vod_play_from: vodPlayFrom,
        vod_play_url: vodPlayUrl,
        vod_play_sources: sources,
      }],
    };
  } catch (e) {
    log('error', `detail 失败: ${e.message}`);
    return { list: [] };
  }
}

function extractPlayerObj(html) {
  const idx = html.indexOf('player_aaaa');
  if (idx < 0) return null;
  const start = html.indexOf('{', idx);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < html.length && i < start + 30000; i++) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)); } catch (_) { break; }
      }
    }
  }
  // 回退：直接从片段匹配 url 与 encrypt
  const seg = html.slice(idx, idx + 5000);
  const um = seg.match(/"url"\s*:\s*"([^"]+)"/);
  const em = seg.match(/"encrypt"\s*:\s*(\d+)/);
  if (um) {
    let u = um[1].replace(/\\\//g, '/');
    if (Number(em && em[1]) === 2) {
      try { u = decodeURIComponent(Buffer.from(u, 'base64').toString('utf8')); } catch (_) {}
    } else if (Number(em && em[1]) === 1) {
      try { u = decodeURIComponent(u); } catch (_) {}
    }
    return { url: u };
  }
  return null;
}

async function play(params) {
  const playId = String(params.playId || '').trim();
  const target = absUrl(playId);
  if (!target) return { urls: [], parse: 1, header: {} };
  try {
    const { html, url: pageUrl } = await fetchHtml(target);
    const pdata = extractPlayerObj(html);
    let u = (pdata && pdata.url || '').replace(/\\\//g, '/').trim();
    if (!u) throw new Error('未找到 player_aaaa 播放地址');
    const isDirect = /\.(m3u8|mp4)(\?|$)/i.test(u);
    if (isDirect) {
      return {
        urls: [{ name: '播放', url: u }],
        url: u,
        flag: params.flag || '',
        parse: 0,
        jx: 0,
        header: {},
      };
    }
    // 非直链尝试嗅探
    if (typeof OmniBox.sniffVideo === 'function') {
      try {
        const sn = await OmniBox.sniffVideo({ url: pageUrl, header: { 'User-Agent': UA, Referer: activeHost + '/' } });
        const snUrl = sn && (sn.url || (sn.urls && sn.urls[0] && sn.urls[0].url));
        if (snUrl) return { urls: [{ name: '嗅探', url: snUrl }], url: snUrl, parse: 0, header: {} };
      } catch (_) {}
    }
    return { urls: [{ name: '解析', url: u }], url: u, parse: 1, header: { 'User-Agent': UA, Referer: activeHost + '/' } };
  } catch (e) {
    log('error', `play 失败: ${e.message}`);
    return { urls: [], parse: 1, header: {} };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
