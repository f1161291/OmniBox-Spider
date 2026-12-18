// @name 51fans1
// @author 宝宝巴士
// @description 51fans1（51fans1.cc 站群，fg4 模板）视频采集：首页 / 173 个分类 / 搜索 / 详情 / 播放。分享页 #article-videos 的 data-url + data-cdnline 与页面 fg4CdnLines 拼出多路线 m3u8 直链（AES-128）
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/51fans1.js
// @dependencies axios,cheerio

/**
 * 51fans1 v1.1.0（2026-12-18 重写为真实模板 fg4）
 *
 * 站点模板（实测 51fans1.cc）：
 *  - 路由：首页 / 与 /page/{n}/（page-info 形如 1/47）
 *          分类 /category/{slug}/ 与 /category/{slug}/{n}/
 *          搜索 /search/{kw}/ 与 /search/{kw}/{n}/（?s= 是 404，必须用路径形式）
 *          详情 /video/{id}/、标签 /tag/{tag}/、换站页 /video/goHome/
 *  - 卡片：article.fg4-card（广告是 fg4-card--ad，要跳过）
 *          a.fg4-card-media[href="/video/{id}/"]、h3>a 标题、img[data-cover] 封面（src 是 loading.jpg）
 *          span.fg4-card-duration 时长、span.fg4-card-category 分类、.fg4-card-meta 播放量
 *  - 详情：h1 标题、.fg4-detail-meta 两个 span（播放量 + 时长）、.fg4-detail-tags a 标签、
 *          meta[name=description] 简介；播放区 <div id="article-videos" data-url=相对m3u8 data-cdnline=主CDN>
 *          页面内联 var fg4CdnLines=[{cdnLine,cdnName}] 列出多路线 CDN
 *          详情页没有本视频封面 → 用标题去 /search/{title}/ 找同 id 卡片取 data-cover
 *  - 播放：cdnLine + data-url 拼成 m3u8（AES-128），不校验 Referer，无需签名
 *  - 域名：51fans1.cc 可达；51fans1.com 被机房/TLS RST；用 FANS1_HOST 可换池
 */

'use strict';

let axios, cheerio;
try { axios = require('axios'); } catch (_) { axios = null; }
try { cheerio = require('cheerio'); } catch (_) { cheerio = null; }

let OmniBox;
try {
  OmniBox = require('omnibox_sdk');
} catch (_) {
  OmniBox = {
    log(level, msg) {
      try { process.stderr.write(`[${String(level).toUpperCase()}] ${msg}\n`); } catch (e) {}
    },
    getCache() { return null; },
    setCache() {},
  };
}

let runner;
try {
  runner = require('spider_runner');
} catch (_) {
  runner = { run() {} };
}

const SCRIPT_VERSION = '1.1.0';
const PREFIX = '[51fans1]';
const DEFAULT_HOSTS = ['https://51fans1.cc', 'https://51fans1.com'];
const UA = String(process.env.FANS1_UA || '').trim() || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.FANS1_TIMEOUT || 15000) || 15000);
const PAGE_SIZE = 20;
const CACHE_KEY_HOST = 'f51:goodhost';
const HOST_TTL = 6 * 3600;
const FLAG = '51fans';

/* category 面板（从首页 #fg4-category-panel 抓取，剔除扫码/分组空壳） */
const CATEGORIES = [
  {"type_name":"🌸桃花朵朵开","type_id":"cate4"},{"type_name":"🍑人间水蜜桃","type_id":"cate5"},{"type_name":"🌈 蜜桃心选周榜","type_id":"cate6"},{"type_name":"🔞 蜜桃成熟时","type_id":"cate7"},
  {"type_name":"🥂桃之夭夭第三期","type_id":"cate8"},{"type_name":"🎆新年特辑 (ps:祝大家马年大吉）","type_id":"cate9"},{"type_name":"👑 女神精选","type_id":"cate10"},{"type_name":"🌸 日本AV（中文字幕）","type_id":"cate11"},
  {"type_name":"👑 蜜液低语","type_id":"cate12"},{"type_name":"🍑 桃色微醺夜","type_id":"cate13"},{"type_name":"🎬 三级剧情（港韩经典）","type_id":"cate14"},{"type_name":"🔍 探花精选","type_id":"cate15"},
  {"type_name":"网黄合集","type_id":"cate17"},{"type_name":"饼干姐姐","type_id":"cate18"},{"type_name":"台北娜娜","type_id":"cate19"},{"type_name":"桥本香菜","type_id":"cate20"},
  {"type_name":"玩偶姐姐","type_id":"cate21"},{"type_name":"😻黑猫露娜酱（小水水闺蜜）","type_id":"cate22"},{"type_name":"kittykum","type_id":"cate23"},{"type_name":"kitty","type_id":"cate24"},
  {"type_name":"樱空桃桃","type_id":"cate25"},{"type_name":"ONLY FANS","type_id":"cate26"},{"type_name":"Naomiii","type_id":"cate27"},{"type_name":"👠行简（抖音御姐）","type_id":"cate28"},
  {"type_name":"小水水","type_id":"cate29"},{"type_name":"苏畅","type_id":"cate30"},{"type_name":"阿朱","type_id":"cate31"},{"type_name":"御梦子","type_id":"cate32"},
  {"type_name":"hongkong doll","type_id":"cate33"},{"type_name":"柚子猫","type_id":"cate34"},{"type_name":"cola酱","type_id":"cate35"},{"type_name":"辛尤里","type_id":"cate36"},
  {"type_name":"兔子米菲","type_id":"cate37"},{"type_name":"米胡桃","type_id":"cate38"},{"type_name":"狐不妖","type_id":"cate39"},{"type_name":"鸡教练","type_id":"cate40"},
  {"type_name":"NicoLove","type_id":"cate41"},{"type_name":"下面有根棒棒糖","type_id":"cate42"},{"type_name":"🩱金主调教（精盆之物）","type_id":"cate44"},{"type_name":"迷奸/强奸","type_id":"cate45"},
  {"type_name":"骚浪反差婊","type_id":"cate46"},{"type_name":"SM调教","type_id":"cate47"},{"type_name":"熟女少妇","type_id":"cate48"},{"type_name":"绿帽/偷情","type_id":"cate49"},
  {"type_name":"足交","type_id":"cate50"},{"type_name":"肛交","type_id":"cate51"},{"type_name":"百合女同","type_id":"cate52"},{"type_name":"偷拍","type_id":"cate53"},
  {"type_name":"孕妇","type_id":"cate54"},{"type_name":"自慰潮吹","type_id":"cate55"},{"type_name":"车震/野战","type_id":"cate56"},{"type_name":"黑料吃瓜","type_id":"cate57"},
  {"type_name":"口爆吞精","type_id":"cate58"},{"type_name":"TS人妖","type_id":"cate59"},{"type_name":"男上加男","type_id":"cate60"},{"type_name":"乱伦合集","type_id":"cate62"},
  {"type_name":"兄妹乱伦","type_id":"cate63"},{"type_name":"父女乱伦","type_id":"cate64"},{"type_name":"母子乱伦","type_id":"cate65"},{"type_name":"姐弟乱伦","type_id":"cate66"},
  {"type_name":"乱交群P","type_id":"cate67"},{"type_name":"少女精选","type_id":"cate69"},{"type_name":"制服诱惑","type_id":"cate70"},{"type_name":"女神尤物","type_id":"cate71"},
  {"type_name":"童颜巨乳","type_id":"cate72"},{"type_name":"白虎MM","type_id":"cate73"},{"type_name":"学妹校花","type_id":"cate74"},{"type_name":"清纯萝莉","type_id":"cate75"},
  {"type_name":"💘主播研究所（播你所愿）","type_id":"cate77"},{"type_name":"ASMR精选","type_id":"cate78"},{"type_name":"Yoonying","type_id":"cate79"},{"type_name":"椰椰拿铁","type_id":"cate80"},
  {"type_name":"璐璐哄睡屋","type_id":"cate81"},{"type_name":"yuuu","type_id":"cate82"},{"type_name":"ポメ子-波美子","type_id":"cate83"},{"type_name":"高画質","type_id":"cate84"},
  {"type_name":"阿郁的小黑猫","type_id":"cate85"},{"type_name":"小编精选","type_id":"cate87"},{"type_name":"FC2 无码","type_id":"cate88"},{"type_name":"韩国影片","type_id":"cate89"},
  {"type_name":"伦理","type_id":"cate90"},{"type_name":"素人","type_id":"cate91"},{"type_name":"无码影片","type_id":"cate92"},{"type_name":"中文字幕","type_id":"cate93"},
  {"type_name":"轮奸强奸","type_id":"cate94"},{"type_name":"巨乳","type_id":"cate95"},{"type_name":"人妻少妇","type_id":"cate96"},{"type_name":"AV解说","type_id":"cate97"},
  {"type_name":"VR","type_id":"cate98"},{"type_name":"无套内射","type_id":"cate99"},{"type_name":"重口调教","type_id":"cate100"},{"type_name":"波多野結衣","type_id":"cate101"},
  {"type_name":"三上优雅","type_id":"cate102"},{"type_name":"深田咏美","type_id":"cate103"},{"type_name":"松本一香","type_id":"cate104"},{"type_name":"河北彩花","type_id":"cate105"},
  {"type_name":"瀬戸环奈","type_id":"cate106"},{"type_name":"森泽佳奈","type_id":"cate107"},{"type_name":"枫可怜 (田中柠檬)","type_id":"cate108"},{"type_name":"传媒合集","type_id":"cate110"},
  {"type_name":"蜜桃传媒","type_id":"cate111"},{"type_name":"麻豆传媒","type_id":"cate112"},{"type_name":"台湾swag","type_id":"cate113"},{"type_name":"大象传媒","type_id":"cate114"},
  {"type_name":"糖心传媒","type_id":"cate115"},{"type_name":"91制片厂","type_id":"cate116"},{"type_name":"乌托邦","type_id":"cate117"},{"type_name":"爱神传媒","type_id":"cate118"},
  {"type_name":"性世界传媒","type_id":"cate119"},{"type_name":"精东传媒","type_id":"cate120"},{"type_name":"果冻传媒","type_id":"cate121"},{"type_name":"星空无限传媒","type_id":"cate122"},
  {"type_name":"香蕉视频","type_id":"cate123"},{"type_name":"爱豆传媒","type_id":"cate124"},{"type_name":"天美传媒","type_id":"cate125"},{"type_name":"里番","type_id":"cate127"},
  {"type_name":"动态日漫","type_id":"cate128"},{"type_name":"泡面番","type_id":"cate129"},{"type_name":"国产同人","type_id":"cate130"},{"type_name":"元神启动","type_id":"cate131"},
  {"type_name":"斗破苍穹","type_id":"cate132"},{"type_name":"斗罗大陆","type_id":"cate133"},{"type_name":"完美世界","type_id":"cate134"},{"type_name":"超清3D动漫","type_id":"cate135"},
  {"type_name":"Cosplay","type_id":"cate136"},{"type_name":"其他","type_id":"cate137"},{"type_name":"欧美精选","type_id":"cate139"},{"type_name":"啄木鸟","type_id":"cate140"},
  {"type_name":"黑人巨屌","type_id":"cate141"},{"type_name":"洋马品鉴","type_id":"cate142"},{"type_name":"萝莉","type_id":"cate143"},{"type_name":"调教","type_id":"cate144"},
  {"type_name":"戶外","type_id":"cate145"},{"type_name":"菲律宾","type_id":"cate146"},{"type_name":"泰國","type_id":"cate147"},{"type_name":"印度","type_id":"cate148"},
  {"type_name":"肛交","type_id":"cate149"},{"type_name":"群交","type_id":"cate150"},{"type_name":"老北鼻","type_id":"cate151"},{"type_name":"杂交","type_id":"cate152"},
  {"type_name":"69式","type_id":"cate153"},{"type_name":"综合","type_id":"cate154"},{"type_name":"AI换脸","type_id":"cate155"},{"type_name":"SM教學頻道","type_id":"cate157"},
  {"type_name":"中指通一下","type_id":"cate158"},{"type_name":"小哥哥艾理","type_id":"cate159"},{"type_name":"Dr.She許藍方","type_id":"cate160"},{"type_name":"1G.老濕","type_id":"cate161"},
  {"type_name":"系统认知方法论","type_id":"cate162"},{"type_name":"挖掘你的聊天天赋","type_id":"cate163"},{"type_name":"约会黄金法则","type_id":"cate164"},{"type_name":"男生恋商提升课","type_id":"cate165"},
  {"type_name":"男女徵信社","type_id":"cate166"},{"type_name":"薇傲的性趣","type_id":"cate167"},{"type_name":"一三蜜桃說 Dr.Yishan","type_id":"cate168"},{"type_name":"Carrie雨千","type_id":"cate169"},
  {"type_name":"全部","type_id":"cate170"},{"type_name":"糖芯女郎","type_id":"cate172"},{"type_name":"JVID精选","type_id":"cate173"},{"type_name":"抖阴风","type_id":"cate174"},
  {"type_name":"嫩穴动漫","type_id":"cate175"},{"type_name":"蜜桃甄选","type_id":"cate176"},{"type_name":"花季少女","type_id":"cate177"},{"type_name":"熟女淫妻","type_id":"cate178"},
  {"type_name":"独家黑料","type_id":"cate179"},{"type_name":"网红直播","type_id":"cate180"},{"type_name":"探花专家","type_id":"cate181"},{"type_name":"特殊性癖","type_id":"cate182"},
  {"type_name":"监控偷拍","type_id":"cate183"},{"type_name":"国产重口","type_id":"cate184"},{"type_name":"猎奇人兽","type_id":"cate185"},{"type_name":"高潮秘籍","type_id":"cate186"},
  {"type_name":"欧版千人斩","type_id":"cate187"}
];

const CLASSES = [{ type_name: '最新', type_id: 'home' }].concat(CATEGORIES);

/* ---------------------------- 基础工具 ---------------------------- */

function log(level, msg) {
  const text = `${PREFIX} ${msg}`;
  try { process.stderr.write(`[${String(level).toUpperCase()}] ${text}\n`); } catch (e) {}
  try {
    if (OmniBox && typeof OmniBox.log === 'function') {
      Promise.resolve(OmniBox.log(level, text)).catch(() => {});
    }
  } catch (e) {}
}

function str(v) {
  return v == null ? '' : String(v);
}

function clean(s) {
  return str(s).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function decodeHtml(s) {
  return str(s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function hosts() {
  const env = process.env.FANS1_HOST || '';
  const arr = env.split(/[,，]/).map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return arr.length ? arr : DEFAULT_HOSTS.slice();
}

function b64urlEncode(s) {
  return Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s) {
  let t = str(s).replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  return Buffer.from(t, 'base64').toString('utf8');
}

function encodePlayId(obj) {
  try { return 'f51_' + b64urlEncode(JSON.stringify(obj)); } catch (e) { return ''; }
}

function decodePlayId(raw) {
  let s = str(raw);
  if (s.startsWith('f51_')) s = s.slice(4);
  else if (s.startsWith('f51$')) s = s.slice(4);
  else return null;
  try { return JSON.parse(b64urlDecode(s)); } catch (e) { return null; }
}

function absUrl(u, base) {
  let s = str(u).trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return 'https:' + s;
  let origin = 'https://51fans1.cc';
  try { const bu = new URL(base || origin); origin = `${bu.protocol}//${bu.host}`; } catch (e) {}
  return origin + (s.startsWith('/') ? s : '/' + s);
}

/* ---------------------------- 网络层 ---------------------------- */

async function httpGet(url, referer) {
  if (!axios) return { status: 0, body: '', error: 'axios missing' };
  try {
    const res = await axios.get(url, {
      timeout: TIMEOUT,
      responseType: 'text',
      transformResponse: [(d) => d],
      validateStatus: () => true,
      maxRedirects: 5,
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Referer': referer || (hosts()[0] + '/'),
      },
    });
    const body = typeof res.data === 'string' ? res.data : str(res.data);
    return { status: res.status || 0, body, headers: res.headers || {} };
  } catch (e) {
    return { status: 0, body: '', error: str(e && e.message || e) };
  }
}

function looksLikeSite(html) {
  const s = str(html);
  if (!s) return false;
  const head = s.slice(0, 3000);
  if (/Attention Required|Just a moment|challenge-platform|请点击继续访问|Verify you are human/i.test(head)) return false;
  return /fg4-card|article-videos|fg4-|51fans/i.test(s);
}

async function getCacheSafe(key) {
  try { if (OmniBox && typeof OmniBox.getCache === 'function') return await OmniBox.getCache(key); } catch (e) {}
  return null;
}

async function setCacheSafe(key, val, ttl) {
  try { if (OmniBox && typeof OmniBox.setCache === 'function') await OmniBox.setCache(key, val, ttl); } catch (e) {}
}

async function fetchPath(path, tag) {
  const list = hosts();
  const cached = str(await getCacheSafe(CACHE_KEY_HOST));
  let ordered = list.slice();
  if (cached && list.indexOf(cached) >= 0) ordered = [cached].concat(list.filter((h) => h !== cached));
  for (const host of ordered) {
    const url = host + path;
    const r = await httpGet(url);
    if (r.status === 200 && looksLikeSite(r.body)) {
      await setCacheSafe(CACHE_KEY_HOST, host, HOST_TTL);
      return { ok: true, host, url, html: r.body };
    }
    await log('warn', `fetch ${tag || path} ${host} status=${r.status}${r.error ? ' ' + r.error : ' len=' + str(r.body).length}`);
  }
  return { ok: false, host: list[0], url: list[0] + path, html: '' };
}

/* ---------------------------- 解析 ---------------------------- */

function parsePageCount($, html) {
  try {
    const info = $('.page-info').first().text();
    const m = str(info).match(/(\d+)\s*\/\s*(\d+)/);
    if (m) return Math.max(1, Number(m[2]));
  } catch (e) {}
  try {
    const m = str(html).match(/\.page-info[^>]*>\s*\d+\s*\/\s*(\d+)/);
    if (m) return Math.max(1, Number(m[1]));
  } catch (e) {}
  try {
    const max = $('#pageNum').attr('max');
    if (max && Number(max) > 0) return Number(max);
  } catch (e) {}
  try {
    let mx = 1;
    $('a[href]').each((_, el) => {
      const href = str($(el).attr('href'));
      const m = href.match(/\/(?:page|search\/[^/]+|category\/[^/]+)\/(\d+)\/?$/);
      if (m) mx = Math.max(mx, Number(m[1]));
    });
    return mx;
  } catch (e) {
    return 1;
  }
}

function parseCards(html, host) {
  const out = [];
  const seen = new Set();
  if (!cheerio) return out;
  let $;
  try { $ = cheerio.load(str(html)); } catch (e) { return out; }
  $('article.fg4-card').each((_, el) => {
    try {
      const $el = $(el);
      const cls = str($el.attr('class'));
      if (/fg4-card--ad/.test(cls)) return;
      const $media = $el.find('a.fg4-card-media').first();
      const $link = $media.length ? $media : $el.find('h3 a').first();
      const href = str($link.attr('href')) || str($el.find('h3 a').first().attr('href'));
      const m = href.match(/\/video\/(\d+)/) || href.match(/[?&]id=(\d+)/);
      if (!m) return;
      const id = m[1];
      if (seen.has(id)) return;
      seen.add(id);
      const $h3a = $el.find('h3 a').first();
      const $img = $el.find('img').first();
      let title = clean(decodeHtml($h3a.text() || $link.attr('title') || $img.attr('alt') || ''));
      let pic = str($img.attr('data-cover') || $img.attr('data-original') || $img.attr('data-src') || '').trim();
      if (/loading\.jpg/i.test(pic)) pic = '';
      const duration = clean($el.find('.fg4-card-duration').first().text());
      const category = clean($el.find('.fg4-card-category').first().text());
      const meta = clean($el.find('.fg4-card-meta').first().text());
      const remarks = [duration, meta].filter(Boolean).join(' · ');
      out.push({
        vod_id: id,
        vod_name: title || ('51fans_' + id),
        vod_pic: absUrl(pic, host),
        vod_remarks: remarks,
        vod_duration: duration,
        vod_category: category,
      });
    } catch (e) {}
  });
  return out;
}

function parseCdnLines(html) {
  const lines = [];
  const s = str(html);
  let raw = null;
  const m = s.match(/var\s+fg4CdnLines\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (m) {
    try { raw = JSON.parse(m[1]); } catch (e) { raw = null; }
  }
  if (Array.isArray(raw)) {
    raw.forEach((it, i) => {
      try {
        const base = clean(it && (it.cdnLine || it.cdnLineUrl || it.url || it.line || ''));
        if (!base || !/^https?:\/\//i.test(base)) return;
        const name = clean(it.cdnName || it.name || it.title || `播放线路${i + 1}`);
        lines.push({ name: name || `播放线路${i + 1}`, base: base.replace(/\/+$/, '') });
      } catch (e) {}
    });
  }
  return lines;
}

function parseDetail(html, host, id) {
  const res = { title: '', pic: '', desc: '', tags: [], duration: '', views: '', date: '', lines: [], media: '' };
  if (!cheerio) return res;
  let $;
  try { $ = cheerio.load(str(html)); } catch (e) { return res; }
  res.title = clean(decodeHtml($('h1').first().text() || $('meta[property="og:title"]').attr('content') || ''));
  res.desc = clean(decodeHtml($('meta[name="description"]').attr('content') || ''));
  try {
    $('.fg4-detail-tags a').each((_, el) => {
      const t = clean(decodeHtml($(el).text()));
      if (t) res.tags.push(t);
    });
  } catch (e) {}
  try {
    $('.fg4-detail-meta span').each((_, el) => {
      const t = clean($(el).text());
      if (!t) return;
      if (/^\d{1,3}:\d{2}(:\d{2})?$/.test(t)) res.duration = res.duration || t;
      else if (/播放|观看|浏览|次/.test(t) || /^[\d.]+[KkMm万]$/.test(t)) res.views = res.views || t;
    });
  } catch (e) {}
  const $av = $('#article-videos').first();
  res.media = str($av.attr('data-url') || '').trim();
  const cdnLine = str($av.attr('data-cdnline') || '').trim().replace(/\/+$/, '');
  const lines = [];
  if (cdnLine) lines.push({ name: '播放线路01', base: cdnLine });
  parseCdnLines(html).forEach((it) => {
    const exist = lines.find((x) => x.base === it.base);
    if (exist) { if (exist.name === '播放线路01' && it.name) exist.name = it.name; return; }
    lines.push(it);
  });
  res.lines = lines;
  const dm = str(html).match(/"datePublished"\s*:\s*"([^"]+)"/);
  if (dm) res.date = dm[1].slice(0, 10);
  const idGuessed = str(html).match(/\/video\/(\d+)\//);
  res.currentId = idGuessed ? idGuessed[1] : id;
  return res;
}

async function lookupCover(host, id, title) {
  if (!title) return '';
  const cacheKey = 'f51:cover:' + id;
  const cached = str(await getCacheSafe(cacheKey));
  if (cached) return cached;
  const keywords = [title.slice(0, 30), title.slice(0, 8)].filter((k, i, arr) => k && arr.indexOf(k) === i);
  for (const kw of keywords) {
    const r = await fetchPath(`/search/${encodeURIComponent(kw)}/`, 'cover');
    if (!r.ok) continue;
    const cards = parseCards(r.html, r.host);
    const hit = cards.find((c) => c.vod_id === id);
    if (hit && hit.vod_pic) {
      await setCacheSafe(cacheKey, hit.vod_pic, 24 * 3600);
      return hit.vod_pic;
    }
  }
  return '';
}

/* ---------------------------- 方法参数兼容 ---------------------------- */

function pick(obj, names) {
  for (const n of names) {
    const v = obj ? obj[n] : undefined;
    if (v !== undefined && v !== null && String(v).trim() !== '') return v;
  }
  return '';
}

function pickId(p) {
  let raw = pick(p, ['videoId', 'video_id', 'vod_id', 'vodId', 'id', 'ids', 'vid']);
  if (Array.isArray(raw)) raw = raw[0];
  let s = str(raw).trim();
  const m = s.match(/\/video\/(\d+)/);
  if (m) return m[1];
  const d = s.match(/(\d{5,})/);
  if (d) return d[1];
  return s;
}

function normTid(raw) {
  let t = str(raw).trim();
  if (!t) return '';
  const m = t.match(/\/category\/([^/?#]+)/);
  if (m) return m[1];
  t = t.replace(/^\/+|\/+$/g, '');
  if (t.startsWith('category/')) t = t.slice(9);
  return t;
}

/* ---------------------------- 五方法 ---------------------------- */

async function home(params) {
  params = params || {};
  const page = Math.max(1, Number(pick(params, ['page', 'pg']) || 1) || 1);
  const path = page > 1 ? `/page/${page}/` : '/';
  const r = await fetchPath(path, 'home');
  if (!r.ok) {
    await log('error', `home 失败 hosts=${hosts().join(',')}`);
    return { class: CLASSES.slice(), page, pagecount: 0, limit: PAGE_SIZE, total: 0, list: [] };
  }
  let list = [];
  let pagecount = 1;
  try {
    const $ = cheerio.load(r.html);
    pagecount = parsePageCount($, r.html);
    list = parseCards(r.html, r.host);
    await log('info', `home v=${SCRIPT_VERSION} host=${r.host} page=${page} list=${list.length} pagecount=${pagecount}`);
  } catch (e) {
    await log('error', `home 解析失败: ${e && e.message || e}`);
  }
  return { class: CLASSES.slice(), page, pagecount, limit: PAGE_SIZE, total: pagecount * PAGE_SIZE, list };
}

async function category(params) {
  params = params || {};
  let tid = normTid(pick(params, ['categoryId', 'type_id', 'tid', 'category_id', 'typeId', 'id']));
  const page = Math.max(1, Number(pick(params, ['page', 'pg']) || 1) || 1);
  if (!tid || tid === 'home' || tid === '0') {
    const h = await home({ page });
    return { page, pagecount: h.pagecount, limit: PAGE_SIZE, total: h.total, list: h.list };
  }
  const path = page > 1 ? `/category/${encodeURIComponent(tid)}/${page}/` : `/category/${encodeURIComponent(tid)}/`;
  const r = await fetchPath(path, 'category');
  if (!r.ok) {
    await log('error', `category 失败 id=${tid} page=${page}`);
    return { page, pagecount: 0, limit: PAGE_SIZE, total: 0, list: [] };
  }
  let list = [], pagecount = 1;
  try {
    const $ = cheerio.load(r.html);
    pagecount = parsePageCount($, r.html);
    list = parseCards(r.html, r.host);
    await log('info', `category id=${tid} page=${page} list=${list.length} pagecount=${pagecount}`);
  } catch (e) {
    await log('error', `category 解析失败: ${e && e.message || e}`);
  }
  return { page, pagecount, limit: PAGE_SIZE, total: pagecount * PAGE_SIZE, list };
}

async function search(params) {
  params = params || {};
  const kw = clean(pick(params, ['keyword', 'wd', 'q', 'kw', 'search', 'key']));
  const page = Math.max(1, Number(pick(params, ['page', 'pg']) || 1) || 1);
  if (!kw) return { page, pagecount: 0, limit: PAGE_SIZE, total: 0, list: [] };
  const path = page > 1 ? `/search/${encodeURIComponent(kw)}/${page}/` : `/search/${encodeURIComponent(kw)}/`;
  const r = await fetchPath(path, 'search');
  if (!r.ok) {
    await log('error', `search 失败 kw=${kw} page=${page}`);
    return { page, pagecount: 0, limit: PAGE_SIZE, total: 0, list: [] };
  }
  let list = [], pagecount = 1;
  try {
    const $ = cheerio.load(r.html);
    pagecount = parsePageCount($, r.html);
    list = parseCards(r.html, r.host);
    await log('info', `search kw=${kw} page=${page} list=${list.length} pagecount=${pagecount}`);
  } catch (e) {
    await log('error', `search 解析失败: ${e && e.message || e}`);
  }
  return { page, pagecount, limit: PAGE_SIZE, total: pagecount * PAGE_SIZE, list };
}

async function detail(params) {
  params = params || {};
  const id = pickId(params);
  if (!id) {
    await log('warn', 'detail 缺少 id');
    return { list: [] };
  }
  const r = await fetchPath(`/video/${encodeURIComponent(id)}/`, 'detail');
  if (!r.ok) {
    await log('error', `detail 失败 id=${id}`);
    return { list: [] };
  }
  let d;
  try {
    d = parseDetail(r.html, r.host, id);
  } catch (e) {
    await log('error', `detail 解析失败 id=${id}: ${e && e.message || e}`);
    return { list: [] };
  }
  const badTitle = /抱歉，您访问的页面出错了|页面不存在|404/.test(d.title || '');
  const noPlay = !d.media;
  if (badTitle && noPlay) {
    await log('warn', `detail id=${id} 页面无效 title="${d.title}"`);
    return { list: [] };
  }
  let pic = '';
  try { pic = await lookupCover(r.host, id, d.title); } catch (e) {}
  const sources = [];
  const lines = d.lines.slice();
  if (d.media) {
    lines.forEach((ln, i) => {
      const url = /^https?:\/\//i.test(d.media) ? d.media : (ln.base.replace(/\/+$/, '') + '/' + d.media.replace(/^\/+/, ''));
      const playId = encodePlayId({ u: url, n: ln.name, h: r.host });
      sources.push({ name: ln.name || `线路${i + 1}`, episodes: [{ name: '正片', playId }] });
    });
    if (!lines.length) {
      const url = d.media;
      const playId = encodePlayId({ u: url, n: '正片', h: r.host });
      sources.push({ name: '线路1', episodes: [{ name: '正片', playId }] });
    }
  }
  const item = {
    vod_id: id,
    vod_name: d.title || ('51fans_' + id),
    vod_pic: pic,
    vod_content: d.desc,
    vod_tags: d.tags.join(','),
    vod_year: d.date,
    vod_remarks: [d.duration, d.views].filter(Boolean).join(' · '),
    vod_play_from: sources.map((s) => s.name).join('$$$'),
    vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$'),
    vod_play_sources: sources,
  };
  await log('info', `detail id=${id} title="${item.vod_name}" pic=${item.vod_pic ? 'yes' : 'no'} sources=${sources.length}`);
  return { list: [item] };
}

async function play(params) {
  params = params || {};
  let raw = pick(params, ['playId', 'play_id', 'url', 'id', 'vid', 'playUrl']);
  if (Array.isArray(raw)) raw = raw[0];
  raw = str(raw).trim();
  let url = '';
  let name = '正片';
  if (raw.startsWith('f51_') || raw.startsWith('f51$')) {
    const obj = decodePlayId(raw);
    if (obj && obj.u) { url = obj.u; name = obj.n || '正片'; }
  } else if (/^https?:\/\//i.test(raw)) {
    url = raw;
  } else if (/^\d+$/.test(raw)) {
    const d = await detail({ id: raw });
    const src = d.list && d.list[0] && d.list[0].vod_play_sources && d.list[0].vod_play_sources[0];
    const pid = src && src.episodes && src.episodes[0] && src.episodes[0].playId;
    if (pid) {
      const obj = decodePlayId(pid);
      if (obj && obj.u) { url = obj.u; name = obj.n || '正片'; }
    }
  }
  if (!url) {
    await log('warn', `play 无法解析 raw=${raw.slice(0, 60)}`);
    return { urls: [], url: '', flag: FLAG, header: {}, parse: 0 };
  }
  const host = (raw.startsWith('f51_') && decodePlayId(raw) && decodePlayId(raw).h) || hosts()[0];
  const header = { 'User-Agent': UA, 'Referer': host + '/' };
  await log('info', `play parse=0 url=${url.slice(0, 120)}`);
  return { url, urls: [{ name, url }], flag: FLAG, header, parse: 0 };
}

/* ---------------------------- 导出 ---------------------------- */

const EXPORTS = { home, category, detail, search, play };

if (typeof runner !== 'undefined' && runner && typeof runner.run === 'function') {
  runner.run(EXPORTS);
}

if (typeof require !== 'undefined' && require.main === module) {
  (async () => {
    try {
      const cmd = process.argv[2] || 'home';
      const arg = process.argv[3] ? JSON.parse(process.argv[3]) : {};
      const fn = EXPORTS[cmd];
      if (!fn) { process.stderr.write(`unknown cmd ${cmd}\n`); process.exit(2); }
      const out = await fn(arg);
      process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    } catch (e) {
      process.stderr.write(String(e && e.stack || e) + '\n');
      process.exit(1);
    }
  })();
}

module.exports = EXPORTS;
