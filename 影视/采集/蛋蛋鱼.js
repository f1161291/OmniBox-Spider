// @name 蛋蛋鱼
// @author 梦
// @description 页面解析：首页/分类/详情已接入；内置官方域名池与防火墙 Cookie 自动验证；搜索改为站内搜索（聚合兜底）；播放优先解析 yuplayer 接口并还原真实直链
// @version 1.4.6
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/蛋蛋鱼.js
// @dependencies axios,cheerio

const axios = require("axios");
const cheerio = require("cheerio");
const crypto = require("crypto");
const vm = require("vm");
const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");

const HOST_POOL = (process.env.DANDANYU_HOST || process.env.SITE_HOST || "")
  ? [String(process.env.DANDANYU_HOST || process.env.SITE_HOST).replace(/\/+$/, "")]
  : ["https://www.dandanyu.fun", "https://www.dandanyu.cc", "https://www.dandanyu.vip"];
let HOST = HOST_POOL[0];
const UA = process.env.DANDANYU_UA || "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1";

// 防火墙会话 Cookie 缓存（按 origin 隔离）
const sessionCookies = {};
const FIREWALL_CHARS = "PXhw7UT1B0a9kQDKZsjIASmOezxYG4CHo5Jyfg2b8FLpEvRr3WtVnlqMidu6cN";

function mergeCookieHeader(existing, setCookies = []) {
  const store = {};
  const groups = [];
  if (existing) groups.push(String(existing).split(/;\s*/));
  for (const item of setCookies || []) groups.push([String(item || "").split(";")[0]]);
  for (const group of groups) {
    for (const part of group) {
      const raw = String(part || "").trim();
      const idx = raw.indexOf("=");
      if (idx > 0) store[raw.slice(0, idx)] = raw.slice(idx + 1);
    }
  }
  return Object.entries(store).map(([k, v]) => `${k}=${v}`).join("; ");
}

function fwEncrypt(input) {
  let out = "";
  for (const ch of String(input || "")) {
    const idx = FIREWALL_CHARS.indexOf(ch);
    const code = idx === -1 ? ch : FIREWALL_CHARS[(idx + 3) % 62];
    out += FIREWALL_CHARS[Math.floor(Math.random() * 62)] + code + FIREWALL_CHARS[Math.floor(Math.random() * 62)];
  }
  return Buffer.from(out, "binary").toString("base64");
}

function isFirewallPage(text) {
  const t = String(text || "");
  return t.includes("/robot.php") && (t.includes("人机验证") || t.includes("encrypt("));
}

async function solveFirewall(url, cookieHeader, pageHtml = "") {
  const origin = new URL(url).origin;
  const cur = mergeCookieHeader(cookieHeader || sessionCookies[origin] || "", arguments[3] || []);
  const tokenMatch = String(pageHtml || "").match(/token\s*=\s*encrypt\("([^"]+)"\)/);
  const tokenPlain = tokenMatch ? tokenMatch[1] : "MTc5ODcwMzE5Nw==";
  const body = "value=" + encodeURIComponent(fwEncrypt(url)) + "&token=" + encodeURIComponent(fwEncrypt(tokenPlain));
  const res = await http.post(`${origin}/robot.php`, body, {
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: origin + "/",
      ...(cur ? { Cookie: cur } : {}),
    },
    timeout: 12000,
    maxRedirects: 0,
    validateStatus: (s) => s >= 200 && s < 400,
  });
  const nextCk = mergeCookieHeader(cur, res.headers?.["set-cookie"] || []);
  sessionCookies[origin] = nextCk;
  return nextCk;
}

const CLASS_LIST = [
  { type_id: "1", type_name: "电影" },
  { type_id: "2", type_name: "剧集" },
  { type_id: "3", type_name: "综艺" },
  { type_id: "4", type_name: "动漫" }
];

const http = axios.create({
  timeout: 20000,
  validateStatus: () => true,
  headers: {
    "User-Agent": UA,
    Referer: `${HOST}/`
  }
});

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) {
  try { OmniBox.log(level, `[蛋蛋鱼] ${msg}`); } catch {}
}

function absUrl(url, base = HOST) {
  const value = String(url || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("//")) return `https:${value}`;
  try {
    return new URL(value, /^https?:\/\//i.test(base) ? base : `${HOST}/`).toString();
  } catch {
    if (value.startsWith('/')) return `${HOST}${value}`;
    return `${HOST}/${value.replace(/^\/+/, '')}`;
  }
}

function stripHtml(text) {
  return String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function currentUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    const active = new URL(HOST);
    if (u.origin !== active.origin && /dandanyu\./i.test(u.hostname)) {
      return active.origin + u.pathname + u.search;
    }
    return u.toString();
  } catch (_) {
    return String(rawUrl || '');
  }
}

function unwrapJsonString(text) {
  let cur = text;
  for (let i = 0; i < 4; i++) {
    if (typeof cur !== 'string') break;
    const t = cur.trim().replace(/^\ufeff/, '');
    if (t.startsWith('"') && t.endsWith('"') && t.length > 2) {
      try {
        const v = JSON.parse(t);
        if (typeof v === 'string') { cur = v; continue; }
      } catch (_) {}
    }
    break;
  }
  return cur;
}

async function fetchText(url, options = {}) {
  const finalUrl = currentUrl(url);
  const origin = new URL(finalUrl).origin;
  const referer = options.referer ? currentUrl(options.referer) : `${HOST}/`;
  const headers = {
    "User-Agent": UA,
    Referer: referer,
    ...(options.headers || {})
  };
  const storedCk = sessionCookies[origin] || "";
  if (storedCk) headers.Cookie = storedCk;
  const send = async (ck) => {
    const h = { ...headers };
    if (ck) h.Cookie = ck; else delete h.Cookie;
    return http.get(finalUrl, {
      headers: h,
      responseType: options.responseType || 'text',
      timeout: 15000,
      maxRedirects: 5,
      validateStatus: (s) => s >= 200 && s < 400,
    });
  };
  let ck = storedCk;
  let res = await send(ck);
  ck = mergeCookieHeader(ck, res.headers?.["set-cookie"] || []);
  sessionCookies[origin] = ck;
  const bodyText = unwrapJsonString(res.data);
  if (isFirewallPage(bodyText)) {
    ck = await solveFirewall(finalUrl, ck, String(bodyText));
    res = await send(ck);
  }
  sessionCookies[origin] = mergeCookieHeader(ck, res.headers?.["set-cookie"] || []);
  return unwrapJsonString(res.data);
}

async function fetchPost(url, bodyStr, extraHeaders = {}, referer) {
  const finalUrl = currentUrl(url);
  const origin = new URL(finalUrl).origin;
  const ck0 = sessionCookies[origin] || "";
  const send = (ck) => http.post(finalUrl, bodyStr, {
    headers: {
      "User-Agent": UA,
      ...(referer ? { Referer: currentUrl(referer) } : {}),
      ...(ck ? { Cookie: ck } : {}),
      ...extraHeaders,
    },
    timeout: 15000,
    maxRedirects: 5,
    validateStatus: (s) => s >= 200 && s < 400,
  });
  let res = await send(ck0);
  let ck = mergeCookieHeader(ck0, res.headers?.["set-cookie"] || []);
  sessionCookies[origin] = ck;
  if (isFirewallPage(res.data)) {
    ck = await solveFirewall(finalUrl, ck, typeof res.data === 'string' ? res.data : '');
    res = await send(ck);
  }
  sessionCookies[origin] = mergeCookieHeader(sessionCookies[origin] || ck, res.headers?.["set-cookie"] || []);
  if (typeof res.data === 'string') {
    const un = unwrapJsonString(res.data);
    try { res.data = JSON.parse(un); } catch (_) { res.data = un; }
  }
  return res;
}

async function ensureHost() {
  const envHost = process.env.DANDANYU_HOST || process.env.SITE_HOST;
  if (envHost) { HOST = HOST_POOL[0]; return HOST; }
  if (sessionCookies[new URL(HOST).origin] && sessionCookies[new URL(HOST).origin + ':verified']) return HOST;
  for (const cand of HOST_POOL) {
    try {
      const origin = new URL(cand).origin;
      let ck = sessionCookies[origin] || "";
      let r = await http.get(`${origin}/`, {
        headers: { "User-Agent": UA, ...(ck ? { Cookie: ck } : {}) },
        timeout: 10000, maxRedirects: 5, validateStatus: (s) => s >= 200 && s < 400,
      });
      ck = mergeCookieHeader(ck, r.headers?.["set-cookie"] || []);
      sessionCookies[origin] = ck;
      if (isFirewallPage(r.data)) {
        ck = await solveFirewall(`${origin}/`, ck, String(r.data));
        r = await http.get(`${origin}/`, {
          headers: { "User-Agent": UA, ...(ck ? { Cookie: ck } : {}) },
          timeout: 10000, maxRedirects: 5, validateStatus: (s) => s >= 200 && s < 400,
        });
        ck = mergeCookieHeader(ck, r.headers?.["set-cookie"] || []);
        sessionCookies[origin] = ck;
      }
      if (!isFirewallPage(r.data) && String(r.data || "").includes("stui-")) {
        HOST = origin;
        sessionCookies[origin + ':verified'] = "1";
        return HOST;
      }
    } catch (_) {}
  }
  return HOST;
}

function dedupeBy(list, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const key = keyFn(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function isHttpUrl(url) {
  return /^https?:\/\//i.test(String(url || '').trim());
}

function createYuplayerSandbox() {
  const sandbox = {
    console,
    self: {},
    top: {},
    window: { location: { search: '?vid=test' }, parent: { document: { title: 'x' } } },
    document: {
      cookie: '',
      title: '',
      getElementById() {
        return { addEventListener() {}, pause() {}, play() {}, currentTime: 0, innerHTML: '' };
      }
    },
    location: { search: '?vid=test', reload() {} },
    localStorage: { getItem() { return 0; }, setItem() {}, removeItem() {} },
    navigator: { userAgent: UA },
    unescape,
    escape,
    decodeURIComponent,
    encodeURIComponent,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Array,
    Date,
    Math,
    String,
    Number,
    RegExp,
    JSON,
    Hls: function () {},
    DPlayer: function () { return { on() {}, video: { currentTime: 0 }, play() {} }; },
    atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
    md5: (s) => crypto.createHash('md5').update(String(s)).digest('hex')
  };

  function jq() {
    return {
      html() { return this; },
      show() { return this; },
      hide() { return this; },
      append() { return this; },
      on() { return this; },
      click() { return this; },
      addClass() { return this; },
      removeClass() { return this; },
      attr() { return this; },
      text() { return this; },
      ready() { return this; },
      get() { return [{}]; }
    };
  }
  jq.post = function () {};
  sandbox.$ = jq;
  sandbox.jQuery = jq;
  return sandbox;
}

async function decodeYuplayerUrlByPage({ encoded, urlMode, vid, playPageUrl }) {
  const playerPageUrl = `${HOST}/yuplayer/index.php?vid=${encodeURIComponent(vid)}`;
  const html = await fetchText(playerPageUrl, { referer: playPageUrl });
  const startTag = '<script type="text/javascript">';
  const start = html.indexOf(startTag, html.indexOf('<body>'));
  const end = html.lastIndexOf('</script>');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('yuplayer decoder script not found');
  }

  const scriptCode = html.slice(start + startTag.length, end);
  const sandbox = createYuplayerSandbox();
  vm.createContext(sandbox);
  vm.runInContext(scriptCode, sandbox, { timeout: 5000 });

  const decoder = Number(urlMode) === 2 ? sandbox.Decode2 : sandbox.Decode1;
  if (!decoder || typeof decoder.get !== 'function') {
    throw new Error(`yuplayer decoder unavailable for mode=${urlMode}`);
  }

  return String(decoder.get(String(encoded || '')) || '').trim();
}

async function resolveYuplayer(playId) {
  const pageUrl = currentUrl(absUrl(playId));
  const pageHtml = await fetchText(pageUrl, { referer: `${HOST}/` });
  const playerMatch = pageHtml.match(/var\s+player_aaaa\s*=\s*(\{.*?\})<\/script>/s);
  if (!playerMatch) throw new Error('player_aaaa not found');

  const playerData = JSON.parse(playerMatch[1]);
  const encryptedVid = String(playerData?.url || '').trim();
  if (!encryptedVid) throw new Error('empty yuplayer vid');

  const apiUrl = `${HOST}/yuplayer/api.php`;
  const apiRes = await fetchPost(
    apiUrl,
    new URLSearchParams({ vid: encryptedVid }).toString(),
    {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
    },
    `${HOST}/yuplayer/index.php?vid=${encodeURIComponent(encryptedVid)}`
  );

  const payload = typeof apiRes?.data === 'string' ? JSON.parse(unwrapJsonString(apiRes.data)) : apiRes?.data;
  const data = payload?.data;
  if (!payload || Number(payload.code) !== 200 || !data) {
    throw new Error(`yuplayer api invalid: ${JSON.stringify(payload).slice(0, 300)}`);
  }

  let finalUrl = String(data.url || '').trim();
  const urlMode = Number(data.urlmode || 0);
  if (urlMode === 1 || urlMode === 2) {
    finalUrl = await decodeYuplayerUrlByPage({
      encoded: finalUrl,
      urlMode,
      vid: encryptedVid,
      playPageUrl: pageUrl
    });
  }

  if (!isHttpUrl(finalUrl)) {
    throw new Error(`yuplayer final url invalid: ${String(finalUrl).slice(0, 300)}`);
  }

  return {
    url: finalUrl,
    type: String(data.type || '').trim(),
    poster: String(data.poster || '').trim(),
    player: String(data.player || '').trim(),
    urlMode
  };
}

function parseVodCards(html) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const list = [];
  $('.stui-vodlist__box').each((_, el) => {
    const box = $(el);
    const a = box.find('a[href*="/voddetail/"]').first();
    const href = a.attr('href') || '';
    const vodId = (href.match(/\/voddetail\/(\d+)\.html/i) || [])[1] || '';
    if (!vodId) return;
    const title = stripHtml(box.find('h4 a, .title').first().text() || a.attr('title') || box.attr('title') || '');
    const pic = box.find('img').first().attr('data-original') || box.find('img').first().attr('data-src') || box.find('img').first().attr('src') || '';
    const remarks = stripHtml(box.find('.pic-text').first().text());
    list.push({
      vod_id: vodId,
      vod_name: title,
      vod_pic: absUrl(pic),
      vod_remarks: remarks,
    });
  });
  return dedupeBy(list, (item) => item.vod_id && item.vod_name);
}

function extractPageCount(html, currentPage = 1) {
  const matches = [...String(html || "").matchAll(/vodtype\/\d+-(\d+)\.html/gi)].map((m) => Number(m[1]));
  const maxPage = matches.length ? Math.max(...matches) : currentPage;
  return maxPage || currentPage;
}

async function home() {
  try {
    await ensureHost();
    const html = await fetchText(`${HOST}/`);
    let list = parseVodCards(html).slice(0, 40);
    if (!list.length) {
      // 首页结构偶尔变动时，回退到剧集分类第一页，避免首页全空。
      const fallbackHtml = await fetchText(`${HOST}/vodtype/2.html`);
      list = parseVodCards(fallbackHtml).slice(0, 40);
    }
    log('info', `home list=${list.length}`);
    return { class: CLASS_LIST, list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: CLASS_LIST, list: [] };
  }
}

async function category(params) {
  try {
    await ensureHost();
    const categoryId = String(params?.categoryId || '1');
    const page = Math.max(1, Number(params?.page || 1) || 1);
    const url = page > 1 ? `${HOST}/vodtype/${categoryId}-${page}.html` : `${HOST}/vodtype/${categoryId}.html`;
    const html = await fetchText(url);
    const list = parseVodCards(html);
    const pagecount = Math.max(page, extractPageCount(html, page));
    log('info', `category category=${categoryId} page=${page} list=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: list.length, list };
  } catch (e) {
    log('error', `category ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, list: [] };
  }
}

async function aggregateApiSearch(keyword, page) {
  try {
    const searchUrl = `https://www.ymck.pro/API/v2.php?q=${encodeURIComponent(keyword)}&size=50`;
    const base64Data = await fetchText(searchUrl, { referer: HOST + '/' });
    if (!base64Data) return { list: [], page, pagecount: 0, total: 0 };

    const decoded = Buffer.from(String(base64Data).trim(), 'base64').toString('utf8');
    const searchResults = JSON.parse(decoded) || [];
    const targetSites = ["蛋蛋鱼", "蛋蛋", "dandanyu"];
    const list = [];

    for (const item of searchResults) {
      if (!item || typeof item !== 'object') continue;
      const website = String(item.website || '');
      if (!targetSites.some((name) => website.includes(name))) continue;
      const url = String(item.url || '');
      const vodId = (url.match(/\/voddetail\/(\d+)\.html/i) || [])[1] || '';
      if (!vodId) continue;
      list.push({
        vod_id: vodId,
        vod_name: String(item.text || keyword),
        vod_pic: absUrl(item.icon || ''),
        vod_remarks: Array.isArray(item.tags) ? item.tags.filter(Boolean).join(' ') : ''
      });
    }

    return { page: 1, pagecount: 1, total: list.length, list: dedupeBy(list, (item) => item.vod_id) };
  } catch (e) {
    log('error', `aggregate search ${e.message}`);
    return { list: [], page, pagecount: 0, total: 0 };
  }
}

async function detail(params) {
  try {
    await ensureHost();
    const rawId = String(params?.videoId || params?.vod_id || params?.id || '').trim();
    const videoId = (rawId.match(/\/voddetail\/(\d+)\.html/) || [])[1] || rawId;
    if (!videoId) return { list: [] };

    const html = await fetchText(`${HOST}/voddetail/${videoId}.html`);
    const $ = cheerio.load(html, { decodeEntities: false });

    const vodName = stripHtml($('.stui-content__detail .title').first().text()) || stripHtml($('title').first().text()).replace(/详情介绍.*$/, '').trim();
    const vodPic = absUrl($('.stui-content__thumb img').first().attr('data-original') || $('.stui-content__thumb img').first().attr('src') || '');
    const infoLines = $('.stui-content__detail .data').map((_, el) => stripHtml($(el).text())).get();
    const typeLine = infoLines.find((line) => line.includes('类型：')) || '';
    const actorLine = infoLines.find((line) => line.includes('主演：')) || '';
    const directorLine = infoLines.find((line) => line.includes('导演：')) || '';
    const updateLine = infoLines.find((line) => line.includes('更新：')) || '';
    const desc = stripHtml($('.detail-content').first().text()) || stripHtml($('.detail-sketch').first().text()) || stripHtml($('meta[name="description"]').attr('content') || '');

    const typeName = (typeLine.match(/类型：([^/]+)/) || [])[1]?.trim() || '';
    const area = (typeLine.match(/地区：([^/]+)/) || [])[1]?.trim() || '';
    const year = (typeLine.match(/年份：([^/]+)/) || [])[1]?.trim() || '';
    const actor = actorLine.replace(/^主演：/, '').trim();
    const director = directorLine.replace(/^导演：/, '').trim();
    const remarks = updateLine.replace(/^更新：/, '').trim();

    const vodPlaySources = [];
    let currentSource = null;
    $('.stui-vodlist__head, .stui-content__playlist').each((_, el) => {
      const $el = $(el);
      if ($el.hasClass('stui-vodlist__head')) {
        currentSource = stripHtml($el.find('h3').first().text()) || `线路${vodPlaySources.length + 1}`;
        return;
      }
      const episodes = [];
      $el.find('a[href*="/vodplay/"]').each((__, a) => {
        const $a = $(a);
        const href = $a.attr('href') || '';
        const name = stripHtml($a.text()) || stripHtml($a.attr('title') || '');
        if (!href) return;
        episodes.push({ name: name || `第${episodes.length + 1}集`, playId: absUrl(href) });
      });
      if (episodes.length) {
        vodPlaySources.push({ name: currentSource || `线路${vodPlaySources.length + 1}`, episodes });
      }
    });
    if (!vodPlaySources.length) {
      const byLine = new Map();
      for (const m of String(html).matchAll(/href=["']([^"']*\/vodplay\/\d+-(\d+)-\d+\.html)["']/gi)) {
        const line = Number(m[2]);
        const arr = byLine.get(line) || [];
        const href = m[1];
        const full = absUrl(href);
        if (!arr.some(e => e.playId === full)) arr.push({ name: `第${arr.length + 1}集`, playId: full });
        byLine.set(line, arr);
      }
      [...byLine.keys()].sort((a, b) => a - b).forEach(line => {
        const eps = byLine.get(line);
        if (eps && eps.length) vodPlaySources.push({ name: `线路${line}`, episodes: eps });
      });
    }

    log('info', `detail id=${videoId} sources=${vodPlaySources.length}`);
    return {
      list: [{
        vod_id: videoId,
        vod_name: vodName,
        vod_pic: vodPic,
        type_name: typeName,
        vod_area: area,
        vod_year: year,
        vod_actor: actor,
        vod_director: director,
        vod_content: desc,
        vod_remarks: remarks,
        vod_play_sources: vodPlaySources
      }]
    };
  } catch (e) {
    log('error', `detail ${e.message}`);
    return { list: [] };
  }
}

async function search(params) {
  const keyword = String(params?.keyword || params?.wd || '').trim();
  const page = Math.max(1, Number(params?.page || 1) || 1);
  if (!keyword) return { list: [], page, pagecount: 0, total: 0 };

  await ensureHost();
  try {
    const searchUrl = `${HOST}/vodsearch/${encodeURIComponent(keyword)}-------------.html`;
    const html = await fetchText(searchUrl, { referer: `${HOST}/` });
    const $ = cheerio.load(String(html || ''), { decodeEntities: false });
    const list = [];
    $('.stui-vodlist__box').each((_, el) => {
      const box = $(el);
      const a = box.find('a[href*="/voddetail/"]').first();
      const href = a.attr('href') || box.find('a[href*="/voddetail/"]').first().attr('href') || '';
      const vodId = (href.match(/\/voddetail\/(\d+)\.html/i) || [])[1] || '';
      if (!vodId) return;
      const name = stripHtml(box.find('h4 a, .title').first().text() || a.attr('title') || a.text());
      const pic = box.find('img').first().attr('data-original') || box.find('img').first().attr('src') || '';
      const remarks = stripHtml(box.find('.pic-text').first().text());
      list.push({ vod_id: vodId, vod_name: name || keyword, vod_pic: absUrl(pic), vod_remarks: remarks });
    });
    const deduped = dedupeBy(list, (item) => item.vod_id);
    if (deduped.length) {
      log('info', `search(local) keyword=${keyword} list=${deduped.length}`);
      return { list: deduped, page, pagecount: page + 1, total: deduped.length };
    }
  } catch (e) {
    log('error', `local search ${e.message}`);
  }
  const result = await aggregateApiSearch(keyword, page);
  log('info', `search(fallback) keyword=${keyword} list=${result.list.length}`);
  return result;
}


function toAsciiUrl(u) {
  return String(u || "").replace(/[^\x00-\x7F]/g, (ch) => encodeURIComponent(ch)).trim();
}

function probeStream(url, headers = {}) {
  return new Promise((resolve) => {
    try {
      const u = new URL(url);
      const mod = u.protocol === "http:" ? require("http") : require("https");
      let done = false;
      const finish = (r) => { if (!done) { done = true; resolve(r); } };
      const req = mod.get({
        hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search,
        headers: { "User-Agent": UA, Range: "bytes=0-1023", ...headers },
        timeout: 10000, rejectUnauthorized: false, family: 4,
      }, (res) => {
        let bytes = 0;
        res.on("data", (c) => {
          bytes += c.length;
          if (bytes > 0 && (res.statusCode === 200 || res.statusCode === 206)) { try { req.destroy(); } catch (_) {} finish({ ok: true, status: res.statusCode, bytes }); }
        });
        res.on("end", () => finish({ ok: res.statusCode === 200 || res.statusCode === 206, status: res.statusCode, bytes }));
        res.on("error", () => finish({ ok: false, status: res.statusCode || 0 }));
      });
      req.on("error", (e) => finish({ ok: false, err: e.message }));
      req.on("timeout", () => { req.destroy(); finish({ ok: false, err: "timeout" }); });
    } catch (e) { resolve({ ok: false, err: e.message }); }
  });
}

async function play(params) {
  await ensureHost();
  const playIdRaw = String(params?.playId || params?.id || params?.url || "").trim();
  if (!playIdRaw) return { urls: [], parse: 1, header: {} };

  const headersFor = (url) => ({
    "User-Agent": UA,
    "Referer": `${HOST}/`
  });

  const tried = new Set();
  const queue = [currentUrl(playIdRaw)];
  let fallbackUrl = "";

  for (let qi = 0; qi < queue.length && tried.size < 8; qi++) {
    const pid = queue[qi];
    if (tried.has(pid)) continue;
    tried.add(pid);
    try {
      log('info', `play yuplayer ${pid}`);
      const resolved = await resolveYuplayer(pid);
      const finalUrl = toAsciiUrl(resolved.url);
      if (resolved.htmlPage) {}
      if (!fallbackUrl) fallbackUrl = finalUrl;
      // 如果是当前详情页，顺带收集其他线路第一集做备用
      if (qi === 0) {
        try {
          const detailM = pid.match(/\/vodplay\/(\d+)-(\d+)-(\d+)\.html/);
          if (detailM) {
            const dh = await fetchText(`${HOST}/voddetail/${detailM[1]}.html`, { referer: `${HOST}/` });
            const $ = cheerio.load(String(dh || ''), { decodeEntities: false });
            const seenSrc = new Set();
            $('.stui-content__playlist').each((_, box) => {
              const a = $(box).find('a[href*="/vodplay/"]').first();
              const href = a.attr('href') || '';
              if (href && !seenSrc.has(href)) {
                seenSrc.add(href);
                const abs = absUrl(href);
                if (!tried.has(abs) && !queue.includes(abs)) queue.push(abs);
              }
            });
            if (!queue.length || queue.length === 1) {
              const allLinks = $('a[href*="/vodplay/"]').map((_, a) => absUrl($(a).attr('href'))).get();
              const firsts = allLinks.filter(u => /-\d+-1\.html$/.test(u));
              for (const u of Array.from(new Set(firsts))) if (!queue.includes(u)) queue.push(u);
            }
          }
        } catch (_) {}
      }
      const probe = await probeStream(finalUrl, { Referer: `${HOST}/` });
      log('info', `play candidate ${pid} -> host=${(() => { try { return new URL(finalUrl).host; } catch(_) { return ''; } })()} probe=${probe.status || probe.err} ok=${probe.ok}`);
      if (probe.ok) {
        return {
          url: finalUrl,
          urls: [{ name: '默认线路', url: finalUrl }],
          parse: 0,
          header: headersFor(finalUrl),
        };
      }
    } catch (e) {
      log('error', `play yuplayer ${pid} ${e.message}`);
    }
  }

  if (fallbackUrl) {
    return {
      url: fallbackUrl,
      urls: [{ name: '默认线路', url: fallbackUrl }],
      parse: 0,
      header: headersFor(fallbackUrl),
    };
  }

  try {
    log('info', `play sniff ${playIdRaw}`);
    const sniffed = await OmniBox.sniffVideo(playIdRaw, { 'User-Agent': UA, 'Referer': `${HOST}/` });
    if (typeof sniffed === 'string' && isHttpUrl(sniffed)) {
      return { url: sniffed, urls: [{ name: '默认线路', url: sniffed }], parse: 0, header: { 'User-Agent': UA, 'Referer': `${HOST}/` } };
    }
    if (sniffed && sniffed.url && isHttpUrl(sniffed.url)) {
      return { url: sniffed.url, urls: [{ name: '默认线路', url: sniffed.url }], parse: sniffed.parse ?? 0, header: sniffed.headers || sniffed.header || { 'User-Agent': UA, 'Referer': `${HOST}/` } };
    }
  } catch (e) {
    log('error', `play sniff ${e.message}`);
  }

  return { urls: [{ name: '默认线路', url: playIdRaw }], parse: 1, header: { 'User-Agent': UA, 'Referer': `${HOST}/` } };
}
