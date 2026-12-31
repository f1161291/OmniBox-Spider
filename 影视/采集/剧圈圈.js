// @name 剧圈圈
// @author 梦
// @description 影视站：支持首页、分类、详情、搜索与播放（内置官方域名池自动切换，移动端 UA 直连）
// @dependencies cheerio
// @version 1.0.3
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/剧圈圈.js

const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");
const cheerio = require("cheerio");
const crypto = require("crypto");
const vm = require("vm");
const http = require("http");
const https = require("https");

const HOST_POOL = (process.env.JQQ_HOST || process.env.SITE_HOST || "")
  ? [String(process.env.JQQ_HOST || process.env.SITE_HOST).replace(/\/+$/, "")]
  : ["https://www.jqqzx.top", "https://www.jqqzx.cc", "https://www.jqqzx.me", "https://www.jqqzx.one", "https://www.jqqzx.xyz"];
let BASE_URL = HOST_POOL[0];
const UA = process.env.JQQ_UA || "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1";
let lastBaseCheck = 0;

async function ensureBaseUrl() {
  if (process.env.JQQ_HOST || process.env.SITE_HOST) { BASE_URL = HOST_POOL[0]; return BASE_URL; }
  if (Date.now() - lastBaseCheck < 5 * 60 * 1000) return BASE_URL;
  for (const cand of HOST_POOL) {
    try {
      const html = await requestText(`${cand}/`, { timeout: 10000 });
      if (html.includes("module-poster-item") || html.includes("/vod/")) {
        BASE_URL = cand;
        lastBaseCheck = Date.now();
        return BASE_URL;
      }
    } catch (_) {}
  }
  return BASE_URL;
}
const LIST_CACHE_TTL = Number(process.env.JQQ_LIST_CACHE_TTL || 900);
const DETAIL_CACHE_TTL = Number(process.env.JQQ_DETAIL_CACHE_TTL || 1800);
const SEARCH_CACHE_TTL = Number(process.env.JQQ_SEARCH_CACHE_TTL || 600);

const CATEGORY_CONFIG = [
  { id: "dianying", name: "电影" },
  { id: "juji", name: "剧集" },
  { id: "dongman", name: "动漫" },
  { id: "zongyi", name: "综艺" },
  { id: "duanju", name: "短剧" },
];

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

async function requestText(url, options = {}) {
  const res = await requestWithResponse(url, options);
  return String(res.body || "");
}

async function requestWithResponse(url, options = {}) {
  await OmniBox.log("info", `[剧圈圈][request] ${options.method || "GET"} ${url}`);
  const res = await OmniBox.request(url, {
    method: options.method || "GET",
    headers: {
      "User-Agent": UA,
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      Referer: options.referer || `${BASE_URL}/`,
      ...(options.headers || {}),
    },
    body: options.body,
    timeout: options.timeout || 20000,
  });
  const statusCode = Number(res?.statusCode || 0);
  if (!res || statusCode !== 200) {
    throw new Error(`HTTP ${res?.statusCode || "unknown"} @ ${url}`);
  }
  return {
    body: String(res.body || ""),
    headers: res.headers || {},
    statusCode,
  };
}

async function requestTextNative(url, options = {}) {
  await OmniBox.log("info", `[剧圈圈][native-request] ${options.method || "GET"} ${url}`);
  return new Promise((resolve, reject) => {
    const requestUrl = new URL(url);
    const body = options.body == null ? "" : String(options.body);
    const headers = {
      "User-Agent": UA,
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      Referer: options.referer || `${BASE_URL}/`,
      ...(options.headers || {}),
    };
    if (body && headers["Content-Length"] == null && headers["content-length"] == null) {
      headers["Content-Length"] = Buffer.byteLength(body);
    }
    const transport = requestUrl.protocol === "http:" ? http : https;
    const req = transport.request({
      protocol: requestUrl.protocol,
      hostname: requestUrl.hostname,
      port: requestUrl.port || (requestUrl.protocol === "http:" ? 80 : 443),
      path: `${requestUrl.pathname}${requestUrl.search}`,
      method: options.method || "GET",
      headers,
      timeout: options.timeout || 20000,
    }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => {
        const statusCode = Number(res.statusCode || 0);
        if (statusCode !== 200) {
          reject(new Error(`HTTP ${statusCode} @ ${url}`));
          return;
        }
        resolve({
          body: String(data || ""),
          headers: res.headers || {},
          statusCode,
        });
      });
    });
    req.on("timeout", () => {
      req.destroy(new Error(`timeout @ ${url}`));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function getSetCookies(headers = {}) {
  const setCookie = headers["set-cookie"] || headers["Set-Cookie"] || headers["SET-COOKIE"] || [];
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  return list.map((item) => String(item || "").split(";")[0]).filter(Boolean);
}

function mergeCookies(...groups) {
  const store = {};
  for (const group of groups) {
    const items = Array.isArray(group) ? group : [group];
    for (const item of items) {
      const raw = String(item || "").trim();
      const idx = raw.indexOf("=");
      if (idx <= 0) continue;
      store[raw.slice(0, idx).trim()] = raw.slice(idx + 1).trim();
    }
  }
  return Object.entries(store).map(([k, v]) => `${k}=${v}`);
}

async function getCachedText(cacheKey, ttl, producer) {
  try {
    const cached = await OmniBox.getCache(cacheKey);
    if (cached) return String(cached);
  } catch (_) {}
  const value = String(await producer());
  try {
    await OmniBox.setCache(cacheKey, value, ttl);
  } catch (_) {}
  return value;
}

function absoluteUrl(url) {
  try {
    return new URL(String(url || ""), BASE_URL).toString();
  } catch (_) {
    return String(url || "");
  }
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function cleanDisplayText(value) {
  return normalizeText(
    String(value || "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&#160;/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  );
}

function categoryNameById(categoryId) {
  return CATEGORY_CONFIG.find((item) => item.id === String(categoryId))?.name || "影视";
}

function mapListItem($, el) {
  const node = $(el);
  const href = node.attr("href") || node.find("a[href]").first().attr("href") || "";
  const name = cleanDisplayText(
    node.find(".module-poster-item-title").first().text()
    || node.attr("title")
    || node.find("img").first().attr("alt")
    || "",
  );
  const pic = node.find("img").first().attr("data-original") || node.find("img").first().attr("src") || "";
  const remarks = cleanDisplayText(node.find(".module-item-note").first().text());
  return {
    vod_id: absoluteUrl(href),
    vod_name: name,
    vod_pic: absoluteUrl(pic),
    vod_remarks: remarks,
  };
}

function parseList(htmlText) {
  const $ = cheerio.load(htmlText);
  const list = [];
  const seen = new Set();
  $("a.module-poster-item.module-item").each((_, el) => {
    const item = mapListItem($, el);
    if (!item.vod_id || !item.vod_name || seen.has(item.vod_id)) return;
    seen.add(item.vod_id);
    list.push(item);
  });
  return list;
}

function parseSearchList(jsonText) {
  let data = null;
  try {
    data = JSON.parse(String(jsonText || "{}"));
  } catch (_) {
    return [];
  }
  const list = Array.isArray(data?.list) ? data.list : [];
  return list.map((item) => ({
    vod_id: absoluteUrl(`/vod/${item.id}.html`),
    vod_name: cleanDisplayText(item.name || ""),
    vod_pic: absoluteUrl(item.pic || ""),
    vod_remarks: "",
  })).filter((item) => item.vod_id && item.vod_name);
}

function parseInfoItems($) {
  const info = {};
  $(".module-info-item").each((_, el) => {
    const title = cleanDisplayText($(el).find(".module-info-item-title").first().text()).replace(/[：:]$/, "");
    if (!title) return;
    const contentLinks = $(el).find(".module-info-item-content a").toArray().map((a) => cleanDisplayText($(a).text())).filter(Boolean);
    const content = contentLinks.length
      ? contentLinks.join(" / ")
      : cleanDisplayText($(el).find(".module-info-item-content").first().html() || $(el).text()).replace(new RegExp(`^${title}\s*[：:]?\s*`), "");
    info[title] = content;
  });
  return info;
}

function parseDetail(htmlText, detailUrl) {
  const $ = cheerio.load(htmlText);
  const title = cleanDisplayText($(".module-info-heading h1").first().text());
  const pic = absoluteUrl($(".module-item-pic img, .module-info-poster img").first().attr("data-original") || $(".module-item-pic img, .module-info-poster img").first().attr("src") || "");
  const content = cleanDisplayText($(".module-info-introduction-content").first().html() || $(".module-info-introduction-content").first().text());
  const tags = $(".module-info-tag-link a").toArray().map((el) => cleanDisplayText($(el).text())).filter(Boolean);
  const infoData = parseInfoItems($);

  const tabNames = [];
  $("#y-playList .module-tab-item").each((_, el) => {
    const name = cleanDisplayText($(el).attr("data-dropdown-value") || $(el).find("span").first().text());
    if (name) tabNames.push(name);
  });

  const playSources = [];
  $(".his-tab-list").each((idx, box) => {
    const sourceName = tabNames[idx] || `线路${idx + 1}`;
    const episodes = [];
    $(box).find("a.module-play-list-link[href]").each((__, a) => {
      const href = $(a).attr("href") || "";
      const epName = cleanDisplayText($(a).find("span").first().text() || $(a).text());
      if (!href || !epName) return;
      episodes.push({ name: epName, playId: absoluteUrl(href) });
    });
    if (episodes.length) playSources.push({ name: sourceName, episodes });
  });

  return {
    list: [{
      vod_id: detailUrl,
      vod_name: title,
      vod_pic: pic,
      type_name: tags.join(" / "),
      vod_remarks: cleanDisplayText(infoData["备注"] || infoData["状态"] || ""),
      vod_actor: cleanDisplayText(infoData["主演"] || ""),
      vod_director: cleanDisplayText(infoData["导演"] || ""),
      vod_content: content,
      vod_play_sources: playSources,
    }],
  };
}

function base64Decode(str) {
  const safe = String(str || "").replace(/[\r\n\s]/g, "");
  if (!safe) return "";
  const padded = safe + "=".repeat((4 - (safe.length % 4)) % 4);
  try {
    return Buffer.from(padded, "base64").toString("utf-8");
  } catch (_) {
    return "";
  }
}

function md5Hex(input) {
  return crypto.createHash("md5").update(String(input || "")).digest("hex");
}

function xorDecode(encoded) {
  const key = md5Hex("test");
  const txt = base64Decode(encoded);
  let out = "";
  for (let i = 0; i < txt.length; i += 1) {
    out += String.fromCharCode(txt.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  }
  return base64Decode(out);
}

function decodeUrl(enc) {
  const value = String(enc || "").replace(/^error:\/\/apiRes_/, "").trim();
  if (!value) return "";
  try {
    const decoded = xorDecode(value);
    const parts = String(decoded || "").split("/");
    if (parts.length < 3) return "";
    const from = JSON.parse(base64Decode(parts[1]));
    const to = JSON.parse(base64Decode(parts[0]));
    const body = base64Decode(parts.slice(2).join("/"));
    const mapped = String(body || "").replace(/[a-zA-Z]/g, (s) => {
      const i = Array.isArray(from) ? from.indexOf(s) : -1;
      return i > -1 && Array.isArray(to) && to[i] ? to[i] : s;
    }).trim();
    const matchedUrl = mapped.match(/https?:\/\/[^\s'"<>]+/i);
    return matchedUrl ? matchedUrl[0] : mapped;
  } catch (_) {
    return "";
  }
}

function extractPlayerData(htmlText) {
  const html = String(htmlText || "");
  const match = html.match(/player_aaaa\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i);
  if (!match || !match[1]) return null;
  try {
    return JSON.parse(match[1]);
  } catch (_) {
    return null;
  }
}

async function home() {
  await ensureBaseUrl();
  try {
    const html = await getCachedText(`jqq:home:${BASE_URL}`, LIST_CACHE_TTL, () => requestText(`${BASE_URL}/`));
    const list = parseList(html).slice(0, 40);
    await OmniBox.log("info", `[剧圈圈][home] list=${list.length}`);
    return {
      class: CATEGORY_CONFIG.map((item) => ({ type_id: item.id, type_name: item.name })),
      list,
    };
  } catch (e) {
    await OmniBox.log("error", `[剧圈圈][home] ${e.message}`);
    return { class: CATEGORY_CONFIG.map((item) => ({ type_id: item.id, type_name: item.name })), list: [] };
  }
}

async function category(params = {}) {
  await ensureBaseUrl();
  try {
    const categoryId = String(params.categoryId || params.type_id || params.id || "dianying");
    const page = Math.max(1, Number(params.page) || 1);
    const url = `${BASE_URL}/type/${categoryId}/page/${page}.html`;
    const html = await getCachedText(`jqq:${BASE_URL}:category:${categoryId}:${page}`, LIST_CACHE_TTL, () => requestText(url));
    const list = parseList(html).map((item) => ({ ...item, type_name: categoryNameById(categoryId) }));
    await OmniBox.log("info", `[剧圈圈][category] category=${categoryId} page=${page} count=${list.length}`);
    return {
      page,
      pagecount: list.length ? page + 1 : page,
      total: page * list.length + (list.length ? 1 : 0),
      list,
    };
  } catch (e) {
    await OmniBox.log("error", `[剧圈圈][category] ${e.message}`);
    return { page: Number(params.page) || 1, pagecount: Number(params.page) || 1, total: 0, list: [] };
  }
}

async function detail(params = {}) {
  await ensureBaseUrl();
  try {
    const videoId = absoluteUrl(params.videoId || params.id || params.vod_id || "");
    if (!videoId) return { list: [] };
    const html = await getCachedText(`jqq:${BASE_URL}:detail:${videoId}`, DETAIL_CACHE_TTL, () => requestText(videoId));
    const result = parseDetail(html, videoId);
    await OmniBox.log("info", `[剧圈圈][detail] id=${videoId} sources=${result.list?.[0]?.vod_play_sources?.length || 0}`);
    return result;
  } catch (e) {
    await OmniBox.log("error", `[剧圈圈][detail] ${e.message}`);
    return { list: [] };
  }
}

async function search(params = {}) {
  await ensureBaseUrl();
  try {
    const wd = normalizeText(params.wd || params.keyword || params.key || "");
    const page = Math.max(1, Number(params.page) || 1);
    if (!wd) return { list: [] };
    const url = `${BASE_URL}/index.php/ajax/suggest?mid=1&wd=${encodeURIComponent(wd)}`;
    const jsonText = await getCachedText(`jqq:${BASE_URL}:search:${wd}:${page}`, SEARCH_CACHE_TTL, () => requestText(url));
    const list = parseSearchList(jsonText);
    await OmniBox.log("info", `[剧圈圈][search] wd=${wd} count=${list.length}`);
    return {
      page,
      pagecount: 1,
      total: list.length,
      list,
    };
  } catch (e) {
    await OmniBox.log("warn", `[剧圈圈][search] ${e.message}`);
    return { page: 1, pagecount: 1, total: 0, list: [] };
  }
}


function toAsciiUrl(u) {
  return String(u || "").replace(/[^\x00-\x7F]/g, (ch) => encodeURIComponent(ch)).trim();
}

let jxVmCtx = null;
let jxVmTs = 0;
async function getJxVmContext() {
  if (jxVmCtx && Date.now() - jxVmTs < 10 * 60 * 1000) return jxVmCtx;
  const url = `${BASE_URL}/jx/player.php?vid=probe`;
  const res = await requestTextNative(url, { referer: `${BASE_URL}/` });
  const htmlText = String(res?.body || "");
  const codes = [...htmlText.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).filter((t) => t.includes("Decode2") && t.length > 1000);
  if (!codes.length) throw new Error("jx player decode script not found");
  const jq = new Proxy(function () {}, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then") return undefined;
      return (...args) => jq;
    },
    apply() { return jq; }
  });
  const sandbox = {
    console: { log() {}, error() {}, warn() {} },
    location: { href: url, search: "?vid=probe", origin: BASE_URL, hostname: new URL(BASE_URL).hostname, protocol: "https:", pathname: "/jx/player.php", replace() {} },
    navigator: { userAgent: UA },
    document: { cookie: "", title: "x", getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, getContext: () => ({ fillText() {}, fillRect() {}, getImageData: () => ({ data: [0, 0, 0, 255] }) }) }), addEventListener() {}, body: { appendChild() {}, removeChild() {} } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout: () => 0, setInterval: () => 0, clearTimeout() {}, clearInterval() {},
    atob: (s) => Buffer.from(String(s), "base64").toString("binary"), btoa: (s) => Buffer.from(String(s), "binary").toString("base64"),
    unescape, escape, encodeURIComponent, decodeURIComponent, encodeURI, decodeURI,
    md5: (s) => crypto.createHash("md5").update(String(s)).digest("hex"),
    $: jq, jQuery: jq,
  };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.top = sandbox;
  vm.createContext(sandbox);
  vm.runInContext("var MacPlayer = {}; var player_aaaa = {url:'',from:''}; var url=''; var vid=''; var from='';", sandbox);
  for (const code of codes) vm.runInContext(code, sandbox, { timeout: 5000 });
  jxVmCtx = sandbox;
  jxVmTs = Date.now();
  return jxVmCtx;
}

function decodeJxUrl(sb, rawUrl) {
  const val = String(rawUrl || "").trim();
  if (!val) return "";
  for (const name of ["Decode2", "Decode1"]) {
    try {
      const out = vm.runInContext(`(function(){try{return ${name}.get(${JSON.stringify(val)})||''}catch(e){return ''}})()`, sb, { timeout: 3000 });
      const cleaned = String(out || "").trim();
      if (/^https?:\/\//i.test(cleaned) && !/\u0000/.test(cleaned)) return toAsciiUrl(cleaned);
    } catch (_) {}
  }
  const legacy = decodeUrl(val);
  return /^https?:\/\//i.test(legacy) ? toAsciiUrl(legacy) : "";
}

function probeStream(url, headers = {}) {
  return new Promise((resolve) => {
    try {
      const u = new URL(url);
      const mod = u.protocol === "http:" ? http : https;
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

function extractSourceFirstLinks(htmlText, baseUrl) {
  const out = [];
  const seen = new Set();
  const hrefs = [...String(htmlText || "").matchAll(/<a\b[^>]*class="[^"]*module-play-list-link[^"]*"[^>]*href="([^"]+)"|href="([^"]+)"[^>]*class="[^"]*module-play-list-link/g)];
  for (const m of hrefs) {
    const href = m[1] || m[2] || "";
    if (!href) continue;
    // keep only first episode per line group (-1-1 or line-1)
    const abs = new URL(href, baseUrl).href;
    const key = abs.split("/").pop();
    if (!seen.has(key) && (/(\d+)-(\d+)-1\.html/.test(key) || out.length === 0 || true)) {
      // dedupe by episode-1 pattern grouping later
      if (!seen.has(key)) { seen.add(key); out.push(abs); }
    }
  }
  // group by line number: pick -line-1.html links first
  const firstOfLines = out.filter((u) => /-\d+-1\.html$/.test(u));
  return Array.from(new Set(firstOfLines.length ? firstOfLines : out));
}

async function resolveOneJx(playId) {
  const playRes = await requestTextNative(playId, { referer: `${BASE_URL}/` });
  const htmlText = String(playRes?.body || "");
  const player = extractPlayerData(htmlText);
  const vid = decodeURIComponent(String(player?.url || "")).trim();
  if (!vid) return { url: "", htmlText, error: "empty vid" };
  if (/^https?:\/\/.*\.(m3u8|mp4|flv|m4s)(\?.*)?$/i.test(vid)) return { url: toAsciiUrl(vid), htmlText };
  const playerUrl = `${BASE_URL}/jx/player.php?vid=${encodeURIComponent(vid)}`;
  const playerRes = await requestTextNative(playerUrl, { referer: playId });
  const setCk = (playerRes?.headers?.["set-cookie"] || (playerRes?.headers?.["Set-Cookie"]) || []);
  const cookies = Array.isArray(setCk) ? setCk.map((s) => String(s).split(";")[0]).join("; ") : "";
  const apiRes = await requestTextNative(`${BASE_URL}/jx/api.php`, {
    method: "POST",
    referer: playerUrl,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      Origin: BASE_URL,
      Referer: playerUrl,
      Accept: "*/*",
      ...(cookies ? { Cookie: cookies } : {}),
    },
    body: `vid=${encodeURIComponent(vid)}`,
  });
  const rawBody = String(apiRes?.body || "");
  const sIdx = rawBody.indexOf("{");
  const eIdx = rawBody.lastIndexOf("}");
  let apiJson = null;
  try { apiJson = sIdx >= 0 && eIdx > sIdx ? JSON.parse(rawBody.slice(sIdx, eIdx + 1)) : null; } catch (_) {}
  const rawDataUrl = String(apiJson?.data?.url || "");
  let realUrl = "";
  if (rawDataUrl && Number(apiJson?.code) === 200) {
    try { realUrl = decodeJxUrl(await getJxVmContext(), rawDataUrl); } catch (_) { realUrl = ""; }
    if (!realUrl) realUrl = decodeUrl(rawDataUrl);
  }
  return { url: realUrl, htmlText, rawDataUrl, code: apiJson?.code, type: apiJson?.data?.type };
}

async function play(params = {}, context = {}) {
  await ensureBaseUrl();
  const playIdRaw = String(params?.playId || params?.id || params?.url || "").trim();
  if (!playIdRaw) return { parse: 1, url: "", urls: [], header: {} };
  try {
    const playId = /^https?:\/\//i.test(playIdRaw) ? playIdRaw : `${BASE_URL}${playIdRaw.startsWith("/") ? "" : "/"}${playIdRaw}`;
    const tried = new Set();
    const queue = [playId];
    let fallbackUrl = "";
    for (let qi = 0; qi < queue.length && tried.size < 8; qi++) {
      const pid = queue[qi];
      if (tried.has(pid)) continue;
      tried.add(pid);
      try {
        const r = await resolveOneJx(pid);
        const headers = { "User-Agent": UA, Referer: `${BASE_URL}/jx/` };
        if (r.htmlText && queue.length < 12) {
          for (const cand of extractSourceFirstLinks(r.htmlText, playId).reverse()) {
            if (!tried.has(cand) && !queue.includes(cand)) queue.push(cand);
          }
        }
        if (!r.url) {
          await OmniBox.log("info", `[剧圈圈][play] no url from ${pid} code=${r.code ?? ""}`);
          continue;
        }
        if (!fallbackUrl) fallbackUrl = r.url;
        const probe = await probeStream(r.url, { Referer: `${BASE_URL}/` });
        await OmniBox.log("info", `[剧圈圈][play] candidate ${pid} -> ${r.url.slice(0, 120)} probe=${probe.status || probe.err} ok=${probe.ok}`);
        if (probe.ok) {
          return {
            parse: 0,
            url: r.url,
            urls: [{ name: "播放", url: r.url }],
            header: headers,
            headers,
          };
        }
      } catch (e) {
        await OmniBox.log("warn", `[剧圈圈][play] candidate ${pid} error: ${e.message}`);
      }
    }
    if (fallbackUrl) {
      return {
        parse: 0,
        url: fallbackUrl,
        urls: [{ name: "播放", url: fallbackUrl }],
        header: { "User-Agent": UA, Referer: `${BASE_URL}/jx/` },
        headers: { "User-Agent": UA, Referer: `${BASE_URL}/jx/` },
      };
    }
    return { parse: 1, url: playId, urls: [{ name: "播放页", url: playId }], header: { "User-Agent": UA, Referer: `${BASE_URL}/` }, headers: { "User-Agent": UA, Referer: `${BASE_URL}/` } };
  } catch (e) {
    await OmniBox.log("error", `[剧圈圈][play] ${e.message}`);
    return { parse: 1, url: "", urls: [], header: {} };
  }
}
