// @name NO视频
// @description NO视频 - https://www.novipnoad.net/ 海外剧集电影采集站（iPhone UA 过 CF + WASM ckey/vkey + RC4 直取高清源）
// @dependencies cheerio
// @version 1.0.5
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/NO视频.js

const cheerio = require("cheerio");
const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");

const SITE_HOST = String(process.env.SITE_API || process.env.NOVIDEO_HOST || "https://www.novipnoad.net").replace(/\/$/, "");
const UA_MOBILE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/604.1.14 (KHTML, like Gecko)";
const UA_CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0";
const PLAYER_ORIGINS = String(process.env.NOVIDEO_PLAYER_ORIGIN || "").trim()
  ? [process.env.NOVIDEO_PLAYER_ORIGIN.trim()]
  : ["https://player.novipnoad.net", "https://player.novipnoad.uk"];
const INTEGRITY_MARKER = "/*-- 浏览器完整性检查 --*/";

const CATEGORIES = [
  { type_id: "movie", type_name: "电影", path: "/movie/" },
  { type_id: "tv", type_name: "剧集", path: "/tv/" },
  { type_id: "tv-western", type_name: "欧美剧", path: "/tv/western/" },
  { type_id: "tv-korea", type_name: "韩剧", path: "/tv/korea/" },
  { type_id: "tv-japan", type_name: "日剧", path: "/tv/japan/" },
  { type_id: "tv-hongkong", type_name: "港剧", path: "/tv/hongkong/" },
  { type_id: "tv-taiwan", type_name: "台剧", path: "/tv/taiwan/" },
  { type_id: "tv-thailand", type_name: "泰剧", path: "/tv/thailand/" },
  { type_id: "anime", type_name: "动画", path: "/anime/" },
  { type_id: "shows", type_name: "综艺", path: "/shows/" },
  { type_id: "music", type_name: "音乐", path: "/music/" },
  { type_id: "short", type_name: "短片", path: "/short/" },
  { type_id: "other", type_name: "其他", path: "/other/" },
];

async function logInfo(msg) { try { await OmniBox.log("info", `[NO视频] ${msg}`); } catch (_) {} }
async function logError(msg) { try { await OmniBox.log("error", `[NO视频] ${msg}`); } catch (_) {} }

async function reqRaw(url, headers = {}, timeout = 15000) {
  try {
    const r = await OmniBox.request(url, { method: "GET", headers, timeout });
    return { status: Number(r.statusCode || r.status || 0), body: r.body || "", headers: r.headers || {} };
  } catch (e) {
    return { status: 0, body: "", error: e.message };
  }
}

async function fetchPage(url) {
  let r = await reqRaw(url, { "User-Agent": UA_MOBILE, Referer: SITE_HOST + "/" });
  if (r.status === 200 && r.body && r.body.includes("video-item") || (r.status === 200 && r.body && r.body.includes("playInfo"))) return r.body;
  if (r.status === 200 && r.body && !/Just a moment/i.test(r.body) && !/js-challenge/i.test(r.body) && r.body.length > 3000) return r.body;
  r = await reqRaw(url, { "User-Agent": UA_CHROME, Referer: SITE_HOST + "/" });
  if (r.status === 200 && r.body) return r.body;
  await logError(`请求页面失败 HTTP ${r.status}: ${url}`);
  return "";
}

function absUrl(u = "") {
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u.replace(/^https?:\/\/[^/]*novipnoad\.[a-z.]+/i, SITE_HOST);
  if (u.startsWith("//")) return "https:" + u;
  return SITE_HOST + (u.startsWith("/") ? u : "/" + u);
}

function decodeHtml(s = "") {
  return String(s).replace(/&nbsp;/g, " ").replace(/&#8211;/g, "-").replace(/&#8217;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

function extractNumericId(u = "") {
  const m = String(u).match(/\/(\d+)\.html?/i);
  return m ? m[1] : "";
}

function detectType(u = "") {
  return CATEGORIES.find(c => c.path !== "/tv/" && u.includes(c.path)) || CATEGORIES.find(c => u.includes(c.path)) || null;
}

function rememberUrl(id, url) {
  try { OmniBox.setCache(`novi:url:${id}`, url); } catch (_) {}
}

async function recallUrl(id) {
  try { const v = await OmniBox.getCache(`novi:url:${id}`); if (typeof v === "string" && v) return v; } catch (_) {}
  return "";
}

function parseCard($, el, forceCat) {
  const root = $(el);
  const anchor = root.find(".item-thumbnail a, h3 a, h2 a").first();
  const href = absUrl(anchor.attr("href") || "");
  const title = decodeHtml(root.find(".item-head h3, h3, h2").first().text() || anchor.text() || anchor.attr("title") || "");
  const pic = absUrl(root.find("img[data-original]").first().attr("data-original") || root.find("img[src]").first().attr("src") || "");
  const vodId = extractNumericId(href);
  if (!vodId || !title) return null;
  rememberUrl(vodId, href);
  const cat = forceCat || detectType(href);
  return { vod_id: vodId, vod_name: title, vod_pic: pic, type_id: cat ? cat.type_id : "", type_name: cat ? cat.type_name : "", vod_remarks: "" };
}

function collectCards($, sel, forceCat) {
  const out = [], seen = new Set();
  $(sel).each((_, el) => {
    const c = parseCard($, el, forceCat);
    if (c && !seen.has(c.vod_id)) { seen.add(c.vod_id); out.push(c); }
  });
  return out;
}

function buildPlayId(obj) { return Buffer.from(JSON.stringify(obj), "utf8").toString("base64"); }
function parsePlayId(s) {
  try { return JSON.parse(Buffer.from(String(s || ""), "base64").toString("utf8")); } catch (_) { return {}; }
}

function extractPlayInfo(html) {
  const m = html.match(/window\.playInfo\s*=\s*(\{[^}]+\})/);
  const raw = m ? m[1] : "";
  const pkey = (/pkey\s*:\s*["']([^"']+)["']/.exec(raw) || [])[1] || "";
  const vid = (/vid\s*:\s*["']([^"']+)["']/.exec(raw) || [])[1] || "";
  return { pkey, vid };
}

async function resolveDetailHtml(videoId) {
  const vid = String(videoId || "").trim();
  if (/^https?:\/\//i.test(vid)) {
    const u = absUrl(vid);
    return { url: u, html: await fetchPage(u) };
  }
  const cached = await recallUrl(vid);
  const candidates = cached ? [cached] : [];
  if (!cached) {
    for (const c of CATEGORIES) candidates.push(`${SITE_HOST}${c.path}${vid}.html`);
  }
  for (const u of candidates) {
    const html = await fetchPage(u);
    if (html && (html.includes("playInfo") || html.includes("entry-title")) && !/404!|Page not found/i.test(html)) {
      rememberUrl(vid, u);
      return { url: u, html };
    }
  }
  return { url: "", html: "" };
}

async function home() {
  const classList = CATEGORIES.map(({ type_id, type_name }) => ({ type_id, type_name }));
  try {
    const html = await fetchPage(SITE_HOST + "/");
    const $ = cheerio.load(html || "");
    let list = collectCards($, ".video-item");
    if (!list.length) list = collectCards($, "#content .video-item");
    await logInfo(`home ${list.length} 条`);
    return { class: classList, list: list.slice(0, 24) };
  } catch (e) {
    await logError(`home 异常: ${e.message}`);
    return { class: classList, list: [] };
  }
}

async function category(params) {
  params = params || {};
  const cid = String(params.categoryId || params.type_id || "movie");
  const page = Math.max(1, Number(params.page) || 1);
  const cat = CATEGORIES.find(c => c.type_id === cid) || CATEGORIES[0];
  const base = `${SITE_HOST}${cat.path}`;
  const url = page > 1 ? `${base}page/${page}/?orderby=date` : `${base}?orderby=date`;
  try {
    const html = await fetchPage(url);
    const $ = cheerio.load(html || "");
    const list = collectCards($, ".video-listing-content .video-item, .video-item", cat);
    const next = $("a.nextpostslink[href]").attr("href") || "";
    const hasNext = !!next || $("a[href*='/page/']").toArray().some(a => ($(a).attr("href") || "").includes(`/page/${page + 1}`));
    await logInfo(`category ${cat.type_id} p${page} ${list.length} 条`);
    return { page, pagecount: hasNext ? page + 1 : page, total: page * list.length + (hasNext ? list.length : 0), list };
  } catch (e) {
    await logError(`category 异常: ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function search(params) {
  params = params || {};
  const kw = String(params.wd || params.keyword || "").trim();
  const page = Math.max(1, Number(params.page) || 1);
  if (!kw) return { page, pagecount: 0, total: 0, list: [] };
  try {
    let html = await fetchPage(`${SITE_HOST}/?s=${encodeURIComponent(kw)}${page > 1 ? `&paged=${page}` : ""}`);
    let $ = cheerio.load(html || "");
    let list = collectCards($, ".search-listing-content .video-item, .video-item");
    if (!list.length) {
      const u = page > 1 ? `${SITE_HOST}/search/${encodeURIComponent(kw)}/page/${page}/` : `${SITE_HOST}/search/${encodeURIComponent(kw)}/`;
      html = await fetchPage(u);
      $ = cheerio.load(html || "");
      list = collectCards($, ".search-listing-content .video-item, .video-item");
    }
    const hasNext = $("a.nextpostslink[href]").length > 0 || list.length >= 12;
    await logInfo(`search ${kw} p${page} ${list.length} 条`);
    return { page, pagecount: hasNext ? page + 1 : page, total: page * list.length, list };
  } catch (e) {
    await logError(`search 异常: ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function detail(params) {
  params = params || {};
  const videoId = String(params.vod_id || params.videoId || params.id || "").trim();
  if (!videoId) return { list: [] };
  try {
    const { url, html } = await resolveDetailHtml(videoId);
    if (!html) return { list: [] };
    const $ = cheerio.load(html);
    const finalUrl = absUrl($("meta[property='og:url']").attr("content") || url);
    const title = decodeHtml($("h1.entry-title, h1").first().text());
    const pic = absUrl($("meta[property='og:image']").attr("content") || $("img[data-original]").first().attr("data-original") || "");
    const content = decodeHtml($(".item-content, .video-info-content, .content").first().text());
    const yearM = title.match(/(19|20)\d{2}/);
    const cat = detectType(finalUrl);
    const { pkey, vid } = extractPlayInfo(html);

    const groups = [];
    $(".tm-multilink").each((gi, el) => {
      const grp = $(el);
      let gname = decodeHtml(grp.prevAll("p[id^='linkhead']").first().text() || grp.prevAll("p").first().text()) || `线路${gi + 1}`;
      const eps = [];
      grp.find("a[data-vid], [data-vid]").each((_, btn) => {
        const bvid = String($(btn).attr("data-vid") || "").trim();
        const name = decodeHtml($(btn).text().replace(/<[^>]+>/g, " ")) || `EP${eps.length + 1}`;
        if (bvid && pkey) eps.push({ name, playId: buildPlayId({ videoId: extractNumericId(finalUrl), detailUrl: finalUrl, vid: bvid, pkey, title }) });
      });
      if (eps.length) groups.push({ name: gname.slice(0, 20), episodes: eps });
    });

    if (!groups.length) {
      const singleVid = vid || String($("[data-vid]").first().attr("data-vid") || "").trim();
      if (singleVid && pkey) {
        groups.push({ name: "NO视频", episodes: [{ name: "在线播放", playId: buildPlayId({ videoId: extractNumericId(finalUrl), detailUrl: finalUrl, vid: singleVid, pkey, title }) }] });
      }
    }
    await logInfo(`detail ${videoId} sources=${groups.length} eps=${groups.reduce((s, g) => s + g.episodes.length, 0)}`);
    return {
      list: [{
        vod_id: extractNumericId(finalUrl) || videoId,
        vod_name: title,
        vod_pic: pic,
        vod_content: content,
        vod_year: yearM ? yearM[0] : "",
        type_id: cat ? cat.type_id : "",
        type_name: cat ? cat.type_name : "",
        vod_play_from: groups.map(g => g.name).join("$$$") || "NO视频",
        vod_play_url: groups.map(g => g.episodes.map(e => `${e.name}$${e.playId}`).join("#")).join("$$$") || "",
        vod_play_sources: groups,
      }],
    };
  } catch (e) {
    await logError(`detail 异常: ${e.message}`);
    return { list: [] };
  }
}

const streamCache = new Map();
const CkeyRuntime = { deriveCkeyVkey: (js) => globalThis.__CkeyRuntime.deriveCkeyVkey(js) };
const Rc4Runtime = { decryptCandidates: (c, h, e) => globalThis.__Rc4Runtime.decryptCandidates(c, h, e) };
async function resolveStream(vid, pkey, detailUrl) {
  const ck = `${vid}|${pkey}`;
  const hit = streamCache.get(ck);
  if (hit && Date.now() - hit.ts < 4 * 60 * 1000) return hit.data;

  for (const origin of PLAYER_ORIGINS) {
    try {
      const purl = `${origin}/v1/?url=${encodeURIComponent(vid)}&pkey=${pkey}&ref=${encodeURIComponent(detailUrl)}`;
      const pr = await reqRaw(purl, { "User-Agent": UA_CHROME, Referer: SITE_HOST + "/" });
      if (pr.status !== 200 || !pr.body.includes(INTEGRITY_MARKER)) {
        await logInfo(`player 页未命中完整性脚本 origin=${origin} status=${pr.status}`);
        continue;
      }
      const mi = pr.body.indexOf(INTEGRITY_MARKER);
      const ijs = pr.body.slice(mi + INTEGRITY_MARKER.length).split("</script>")[0];
      const device = (/params\['device']\s*=\s*'(\w+)'/.exec(pr.body) || [])[1] || "pc";
      const kv = CkeyRuntime.deriveCkeyVkey(ijs);
      const vkey = typeof kv.vkey === "string" ? JSON.parse(kv.vkey) : kv.vkey;

      const php = await reqRaw(`${origin}/v1/player.php?id=${encodeURIComponent(vid)}&device=${encodeURIComponent(device)}`, { "User-Agent": UA_CHROME, Referer: purl });
      const jsapi = (/const\s+jsapi\s*=\s*'(.*?)'\s*;/.exec(php.body) || /jsapi\s*=\s*'(.*?)'/.exec(php.body) || [])[1];
      if (!jsapi) { await logInfo(`player.php 未找到 jsapi (${php.status})`); continue; }

      const apiUrl = `${jsapi}?ckey=${String(kv.ckey).toUpperCase()}&ref=${encodeURIComponent(vkey.ref)}&ip=${vkey.ip}&time=${vkey.time}`;
      const ar = await reqRaw(apiUrl, { "User-Agent": UA_CHROME, Referer: origin + "/", Accept: "*/*", "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" });
      const cm = /var\s+videoUrl\s*=\s*JSON\.decrypt\(\s*['"](.*?)['"]\s*\)\s*;/.exec(ar.body) || /JSON\.decrypt\(\s*['"](.*?)['"]\s*\)/.exec(ar.body);
      if (!cm) { await logInfo(`jsapi 未返回 videoUrl (${ar.status})`); continue; }

      const host = new URL(origin).host;
      const dec = Rc4Runtime.decryptCandidates(cm[1], host);
      if (!dec || !dec.obj || !Array.isArray(dec.obj.quality) || !dec.obj.quality.length) continue;
      const qs = dec.obj.quality.filter(q => q && q.url);
      qs.sort((a, b) => (a === dec.obj.quality[dec.obj.defaultQuality || 0] ? -1 : 1) - (b === dec.obj.quality[dec.obj.defaultQuality || 0] ? -1 : 1));
      const result = { urls: qs.map(q => ({ name: q.name || "高清", url: q.url })), parse: 0, header: { "User-Agent": UA_CHROME } };
      streamCache.set(ck, { ts: Date.now(), data: result });
      return result;
    } catch (e) {
      await logInfo(`取流异常 origin=${origin}: ${e.message}`);
    }
  }
  return null;
}

async function play(params) {
  try {
    params = params || {};
    const rawPlayId = params.playId || params.id || "";
    const meta = parsePlayId(rawPlayId);
    let vid = meta.vid || "";
    let pkey = meta.pkey || "";
    const detailUrl = meta.detailUrl || rawPlayId || "";
    if ((!vid || !pkey) && /^https?:\/\//.test(detailUrl)) {
      const html = await fetchPage(detailUrl);
      const pi = extractPlayInfo(html);
      vid = vid || pi.vid; pkey = pkey || pi.pkey;
    }
    if (!vid || !pkey) return { urls: [], parse: 1 };
    const res = await resolveStream(vid, pkey, detailUrl);
    if (res) { if (!res.url && res.urls && res.urls.length) res.url = res.urls[0].url; if (res.parse === 0) res.header = res.header || {}; return res; }
    return { urls: [], parse: 1 };
  } catch (e) {
    await logError(`play 异常: ${e.message}`);
    return { urls: [], parse: 1 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);


// ---- embedded muedsa ckey/vkey WASM interpreter ----
void (function () {
const __mods = {};
// Self-contained muedsa novipnoad ckey/vkey WASM interpreter (MIT)
__mods["./reader.ts"] = (function() {
class Reader {
    data;
    pos;
    constructor(data, pos = 0){
        this.data = data;
        this.pos = pos;
    }
    u8() {
        if (this.pos >= this.data.length) {
            throw new Error(`Wasm 二进制意外结束：偏移 ${this.pos} 处读取 u8 越界`);
        }
        return this.data[this.pos++] & 0xff;
    }
    u32() {
        let result = 0;
        let shift = 0;
        for(;;){
            const b = this.u8();
            result |= (b & 0x7f) << shift;
            if ((b & 0x80) === 0) break;
            shift += 7;
        }
        return result | 0;
    }
    s32() {
        let result = 0;
        let shift = 0;
        let b = 0;
        do {
            b = this.u8();
            result |= (b & 0x7f) << shift;
            shift += 7;
        }while ((b & 0x80) !== 0)
        if (shift < 32 && (b & 0x40) !== 0) {
            result |= -1 << shift;
        }
        return result | 0;
    }
    s64() {
        let result = 0n;
        let shift = 0n;
        let b = 0;
        do {
            b = this.u8();
            result |= BigInt(b & 0x7f) << shift;
            shift += 7n;
        }while ((b & 0x80) !== 0)
        if (shift < 64n && (b & 0x40) !== 0) {
            result |= -1n << shift;
        }
        return BigInt.asIntN(64, result);
    }
    s33() {
        let result = 0;
        let shift = 0;
        let b = 0;
        do {
            b = this.u8();
            result |= (b & 0x7f) << shift;
            shift += 7;
        }while ((b & 0x80) !== 0)
        if (shift < 32 && (b & 0x40) !== 0) {
            result |= -1 << shift;
        }
        return result | 0;
    }
    bytes(n) {
        const end = this.pos + n;
        if (n < 0 || end > this.data.length) {
            throw new Error(`Wasm 二进制意外结束：偏移 ${this.pos} 处读取 ${n} 字节越界`);
        }
        const out = this.data.slice(this.pos, end);
        this.pos = end;
        return out;
    }
    eof() {
        return this.pos >= this.data.length;
    }
}

return { Reader };
})();
__mods["./module.ts"] = (function() {
const { Reader } = __mods["./reader.ts"];
const I32 = 0x7f;
const I64 = 0x7e;
const F32 = 0x7d;
const F64 = 0x7c;
const MEMORY_SIZE = 65536;
const EMPTY_BLOCK = -64;
const FUNC_FORM = 0x60;
const RUN_EXPORT = "run";
class FuncType {
    params;
    results;
    constructor(params, results){
        this.params = params;
        this.results = results;
    }
    get paramCount() {
        return this.params.length;
    }
    get resultCount() {
        return this.results.length;
    }
}
function valTypeName(valType) {
    if (valType === I32) return "i32";
    if (valType === I64) return "i64";
    if (valType === F32) return "f32";
    if (valType === F64) return "f64";
    return `0x${valType.toString(16)}`;
}
class WasmModule {
    memory;
    bodies = [];
    extraLocalsCount = [];
    extraLocalTypes = [];
    types = [];
    exports = new Map();
    table = [];
    globals = [];
    funcTypeIndices = [];
    numImportedFuncs = 0;
    runFuncIdx = -1;
    startFuncIdx = -1;
    constructor(input){
        this.memory = new Uint8Array(MEMORY_SIZE);
        const r = new Reader(input);
        const magicOk = r.u8() === 0x00 && r.u8() === 0x61 && r.u8() === 0x73 && r.u8() === 0x6d;
        if (!magicOk) throw new Error("不是合法的 Wasm 魔数");
        const versionOk = r.u8() === 0x01 && r.u8() === 0x00 && r.u8() === 0x00 && r.u8() === 0x00;
        if (!versionOk) throw new Error("不支持的 Wasm 版本");
        while(!r.eof()){
            const id = r.u8();
            const size = r.u32();
            const start = r.pos;
            switch(id){
                case 1:
                    this.parseTypes(r);
                    break;
                case 2:
                    this.parseImport(r);
                    break;
                case 3:
                    this.parseFunctions(r);
                    break;
                case 4:
                    this.parseTable(r);
                    break;
                case 6:
                    this.parseGlobals(r);
                    break;
                case 7:
                    this.parseExport(r);
                    break;
                case 8:
                    this.startFuncIdx = r.u32();
                    break;
                case 9:
                    this.parseElement(r);
                    break;
                case 10:
                    this.parseCode(r);
                    break;
                case 11:
                    this.parseData(r);
                    break;
                default:
                    break;
            }
            r.pos = start + size;
        }
    }
    codeIndexOf(funcIdx) {
        return funcIdx - this.numImportedFuncs;
    }
    funcType(funcIdx) {
        const typeIdx = this.funcTypeIndices[funcIdx];
        if (typeIdx === undefined) return null;
        return this.types[typeIdx] ?? null;
    }
    tableEntry(index) {
        if (index < 0 || index >= this.table.length) return null;
        const value = this.table[index];
        return value < 0 ? null : value;
    }
    exportFunc(name) {
        return this.exports.get(name) ?? null;
    }
    blockArity(blockType) {
        if (blockType === EMPTY_BLOCK) return 0;
        if (blockType < 0) {
            this.requireI32(blockType & 0x7f, "块的返回类型");
            return 1;
        }
        const type = this.types[blockType];
        if (type === undefined) {
            throw new Error(`非法 blocktype 类型索引 #${blockType}`);
        }
        if (type.paramCount !== 0) {
            throw new Error(`暂不支持带参数的块（type #${blockType}，${type.paramCount} 个参数）`);
        }
        if (type.resultCount > 1) {
            throw new Error(`暂不支持多返回值块（type #${blockType}，${type.resultCount} 个结果）`);
        }
        if (type.resultCount === 1) {
            this.requireI32(type.results[0], "块的返回类型");
        }
        return type.resultCount;
    }
    requireI32(valType, what) {
        if (valType !== I32 && valType !== I64) {
            throw new Error(`${what} 为 ${valTypeName(valType)}，当前引擎仅支持 i32/i64`);
        }
    }
    parseTypes(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++){
            const form = r.u8();
            if (form !== FUNC_FORM) {
                throw new Error(`不支持的类型定义 0x${form.toString(16)}`);
            }
            const params = [];
            const paramCount = r.u32();
            for(let j = 0; j < paramCount; j++)params.push(r.u8());
            const results = [];
            const resultCount = r.u32();
            for(let j = 0; j < resultCount; j++)results.push(r.u8());
            this.types.push(new FuncType(params, results));
        }
    }
    parseImport(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++){
            const moduleLength = r.u32();
            r.bytes(moduleLength);
            const nameLength = r.u32();
            r.bytes(nameLength);
            const kind = r.u8();
            switch(kind){
                case 0:
                    this.funcTypeIndices.push(r.u32());
                    this.numImportedFuncs++;
                    break;
                case 1:
                    this.readTableType(r);
                    break;
                case 2:
                    this.skipLimits(r);
                    break;
                case 3:
                    r.u8();
                    r.u8();
                    break;
                default:
                    throw new Error(`不支持的导入种类 ${kind}`);
            }
        }
    }
    parseFunctions(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++)this.funcTypeIndices.push(r.u32());
    }
    parseTable(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++)this.readTableType(r);
    }
    parseGlobals(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++){
            const valueType = r.u8();
            this.requireI32(valueType, "全局变量类型");
            r.u8();
            const op = r.u8();
            let value;
            if (valueType === I64) {
                if (op !== 0x42) {
                    throw new Error(`不支持的全局变量初始表达式 0x${op.toString(16)}`);
                }
                value = r.s64();
            } else {
                if (op !== 0x41) {
                    throw new Error(`不支持的全局变量初始表达式 0x${op.toString(16)}`);
                }
                value = r.s32();
            }
            if (r.u8() !== 0x0b) throw new Error("全局变量初始表达式缺少 end");
            this.globals.push(value);
        }
    }
    readTableType(r) {
        const elemType = r.u8();
        if (elemType !== 0x70) {
            throw new Error(`不支持的表的元素类型 0x${elemType.toString(16)}`);
        }
        const flags = r.u8();
        const min = r.u32();
        if ((flags & 1) !== 0) r.u32();
        this.table = new Array(min).fill(-1);
    }
    parseElement(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++){
            const flags = r.u32();
            switch(flags){
                case 0:
                    {
                        const offset = this.readOffsetExpr(r);
                        this.writeTable(offset, this.readFuncIndices(r));
                        break;
                    }
                case 2:
                    {
                        const tableIdx = r.u32();
                        if (tableIdx !== 0) {
                            throw new Error(`不支持的间接调用表索引 #${tableIdx}`);
                        }
                        const offset = this.readOffsetExpr(r);
                        const elemKind = r.u8();
                        if (elemKind !== 0) {
                            throw new Error(`不支持的 element 种类 0x${elemKind.toString(16)}`);
                        }
                        this.writeTable(offset, this.readFuncIndices(r));
                        break;
                    }
                default:
                    throw new Error(`不支持的 element 段标志 ${flags}`);
            }
        }
    }
    readOffsetExpr(r) {
        const op = r.u8();
        if (op !== 0x41) {
            throw new Error(`不支持的 table 偏移表达式 0x${op.toString(16)}`);
        }
        const offset = r.s32();
        if (r.u8() !== 0x0b) {
            throw new Error("table 偏移表达式缺少 end");
        }
        return offset;
    }
    readFuncIndices(r) {
        const count = r.u32();
        const funcs = [];
        for(let i = 0; i < count; i++)funcs.push(r.u32());
        return funcs;
    }
    writeTable(offset, funcs) {
        if (offset < 0 || offset + funcs.length > this.table.length) {
            throw new Error(`element 段写入越界：偏移 ${offset}，长度 ${funcs.length}`);
        }
        for(let i = 0; i < funcs.length; i++){
            this.table[offset + i] = funcs[i];
        }
    }
    parseExport(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++){
            const nameLength = r.u32();
            const name = latin1(r.bytes(nameLength));
            const kind = r.u8();
            const index = r.u32();
            if (kind === 0) {
                this.exports.set(name, index);
                if (name === RUN_EXPORT) this.runFuncIdx = index;
            }
        }
    }
    parseCode(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++){
            const bodySize = r.u32();
            const bodyStart = r.pos;
            const localDecl = r.u32();
            let extra = 0;
            const localTypes = [];
            for(let j = 0; j < localDecl; j++){
                const n = r.u32();
                const valType = r.u8();
                extra += n;
                for(let k = 0; k < n; k++)localTypes.push(valType);
            }
            const codeLen = bodyStart + bodySize - r.pos;
            this.bodies.push(r.bytes(codeLen));
            this.extraLocalsCount.push(extra);
            this.extraLocalTypes.push(localTypes);
        }
    }
    parseData(r) {
        const count = r.u32();
        for(let i = 0; i < count; i++){
            const flags = r.u32();
            switch(flags){
                case 0:
                    {
                        r.u8();
                        const offset = r.s32();
                        r.u8();
                        const length = r.u32();
                        this.writeMemory(offset, r.bytes(length));
                        break;
                    }
                case 1:
                    {
                        const length = r.u32();
                        r.bytes(length);
                        break;
                    }
                case 2:
                    {
                        r.u32();
                        r.u8();
                        const offset = r.s32();
                        r.u8();
                        const length = r.u32();
                        this.writeMemory(offset, r.bytes(length));
                        break;
                    }
                default:
                    break;
            }
        }
    }
    writeMemory(offset, data) {
        if (offset < 0 || offset + data.length > this.memory.length) {
            throw new Error(`数据段写入越界：偏移 ${offset}，长度 ${data.length}`);
        }
        this.memory.set(data, offset);
    }
    skipLimits(r) {
        const flags = r.u8();
        r.u32();
        if ((flags & 1) !== 0) r.u32();
    }
}
function latin1(bytes) {
    let text = "";
    for(let i = 0; i < bytes.length; i++){
        text += String.fromCharCode(bytes[i] & 0xff);
    }
    return text;
}

return { F32, F64, FuncType, I32, I64, WasmModule, valTypeName };
})();
__mods["./fingerprint.ts"] = (function() {
const CANVAS_MAGIC = 83927;
const DOM_MAGIC = 61934;
const GRID_CSS_TEXT = /\.style\.cssText\s*=\s*'([^']*grid-template-columns[^']*)'/;
const CSS_TEXT_TEXT = /\.textContent\s*=\s*'([^']*!important[^']*)'/;
const COLUMNS = /grid-template-columns:\s*(\d+)px\s+1fr\s+(\d+)px/;
const GRID_WIDTH = /(?<!min-)width:\s*(\d+)px/;
const HIGH_PRIORITY_RULE = /#[\w-]+\s+\.[\w-]+\s*\{\s*width\s*:\s*(\d+)px\s*!important/;
const FIRST_WIDTH = /width\s*:\s*(\d+)px/;
const MAGIC = /\?\s*(\d{4,})\s*:\s*0/g;
const HEAD_MAGIC_COUNT = 2;
function extractFingerprint(js) {
    return {
        gridWidth: extractGridWidth(js),
        canvasOk: true,
        domOk: true,
        cssWidth: extractCssWidth(js),
        extraMagics: extractMagics(js).slice(HEAD_MAGIC_COUNT)
    };
}
function extractMagics(js) {
    const magics = [];
    for (const match of js.matchAll(MAGIC)){
        const value = toIntOrNull(match[1]);
        if (value !== null) magics.push(value);
    }
    return magics;
}
function djb2Hash(text) {
    let hash = 5381;
    for(let i = 0; i < text.length; i++){
        hash = (hash << 5) + hash + text.charCodeAt(i) >>> 0;
    }
    return hash | 0;
}
function envHash(params) {
    const parts = [
        String(params.gridWidth),
        String(params.canvasOk ? CANVAS_MAGIC : 0),
        String(params.domOk ? DOM_MAGIC : 0),
        String(params.cssWidth),
        ...params.extraMagics.map((magic)=>String(magic))
    ];
    return djb2Hash(parts.join("|"));
}
function extractGridWidth(js) {
    const cssTextMatch = js.match(GRID_CSS_TEXT);
    if (cssTextMatch === null) {
        throw new Error("未找到含 grid-template-columns 的 style.cssText");
    }
    const cssText = cssTextMatch[1];
    const columns = cssText.match(COLUMNS);
    if (columns === null) {
        throw new Error("未解析到 grid-template-columns: Npx 1fr Mpx");
    }
    const left = Number(columns[1]);
    const right = Number(columns[2]);
    const widthMatch = cssText.match(GRID_WIDTH);
    if (widthMatch === null) {
        throw new Error("未解析到 grid 测试的 width:Npx");
    }
    const total = Number(widthMatch[1]);
    return total - left - right;
}
function extractCssWidth(js) {
    const textMatch = js.match(CSS_TEXT_TEXT);
    if (textMatch === null) {
        throw new Error("未找到含 !important 的 textContent");
    }
    const cssText = textMatch[1];
    const highPriority = cssText.match(HIGH_PRIORITY_RULE);
    if (highPriority !== null) return Number(highPriority[1]);
    const firstWidth = cssText.match(FIRST_WIDTH);
    if (firstWidth !== null) return Number(firstWidth[1]);
    throw new Error("未能从 CSS 规则中提取宽度");
}
function toIntOrNull(text) {
    if (!/^\d+$/.test(text)) return null;
    const value = Number(text);
    return value <= 2147483647 ? value : null;
}
const ARRAY_SCRIPT = /var\s+M\s*=\s*\[/;
const ARRAY_MAGIC = /\(\s*(\d+)\s*\*\s*(\d+)\s*\*el\s*\+\s*(\d+)\s*\)/g;
const ARRAY_GRID_CSS = /\.style\.cssText\s*=\s*'([^']*display:grid[^']*)'/;
const ARRAY_GRID_COLUMNS = /\.style\.gridTemplateColumns\s*=\s*'(\d+)px\s+1fr\s+(\d+)px'/;
const ARRAY_CSS_TEXT = /\.textContent\s*=\s*'([^']*!important[^']*)'/;
const ARRAY_HIGH_RULE = /#[\w-]+\s*(?:>|\s)\s*\.[\w-]+\s*\{[^}]*?width\s*:\s*(\d+)px\s*!important/;
const ELEMENT_NODE = 1;
function isFingerprintArrayScript(js) {
    return ARRAY_SCRIPT.test(js);
}
function extractFingerprintValues(js) {
    const cssTextMatch = ARRAY_GRID_CSS.exec(js);
    if (cssTextMatch === null) {
        throw new Error("未找到 grid 测试的 style.cssText");
    }
    const cssText = cssTextMatch[1];
    const widthMatch = cssText.match(GRID_WIDTH);
    if (widthMatch === null) {
        throw new Error("未解析到 grid 测试的 width:Npx");
    }
    const columns = ARRAY_GRID_COLUMNS.exec(js);
    if (columns === null) {
        throw new Error("未解析到 gridTemplateColumns: Npx 1fr Mpx");
    }
    const gridWidth = Number(widthMatch[1]) - Number(columns[1]) - Number(columns[2]);
    const cssWidth = extractArrayCssWidth(js);
    const magics = [];
    for (const match of js.matchAll(ARRAY_MAGIC)){
        magics.push(Number(match[1]) * Number(match[2]) * ELEMENT_NODE + Number(match[3]));
    }
    if (magics.length < 3) {
        throw new Error("未能从完整性检查脚本中提取检测魔数");
    }
    return [
        gridWidth,
        magics[0],
        magics[1],
        cssWidth,
        ...magics.slice(2)
    ];
}
function extractArrayCssWidth(js) {
    const textMatch = ARRAY_CSS_TEXT.exec(js);
    if (textMatch === null) {
        throw new Error("未找到含 !important 的 textContent");
    }
    const cssText = textMatch[1];
    const highPriority = cssText.match(ARRAY_HIGH_RULE);
    if (highPriority !== null) return Number(highPriority[1]);
    const firstWidth = cssText.match(FIRST_WIDTH);
    if (firstWidth !== null) return Number(firstWidth[1]);
    throw new Error("未能从 CSS 规则中提取宽度");
}
function fnv1a32(values) {
    let hash = 0x811c9dc5 | 0;
    for (const value of values){
        hash = Math.imul(hash ^ value, 16777619);
        hash = hash << 13 | hash >>> 19;
    }
    return hash | 0;
}

return { CANVAS_MAGIC, DOM_MAGIC, djb2Hash, envHash, extractFingerprint, extractFingerprintValues, extractMagics, fnv1a32, isFingerprintArrayScript };
})();
__mods["./interpreter.ts"] = (function() {
const { I64 } = __mods["./module.ts"];
const { Reader } = __mods["./reader.ts"];
class WasmTrapError extends Error {
    constructor(message){
        super(`wasm trap: ${message}`);
        this.name = "WasmTrapError";
    }
}
const MAX_CALL_DEPTH = 512;
const MAX_STEPS = 50_000_000;
const HOST_PARAM_COUNT = 4;
const MEMORY_PAGE_SIZE = 65536;
const MAX_MEMORY_PAGES = 256;
const FRAME_BLOCK = 0;
const FRAME_LOOP = 1;
const FRAME_IF = 2;
const FRAME_FUNCTION = 3;
class MiniInterpreter {
    module;
    host;
    step;
    v6;
    maxSteps;
    steps = 0;
    constructor(module, host, maxSteps = MAX_STEPS, step, v6){
        this.module = module;
        this.host = host;
        this.maxSteps = maxSteps;
        this.step = step;
        this.v6 = v6;
    }
    run(funcIdx, arg0) {
        return this.invoke(funcIdx, [
            arg0
        ]);
    }
    invoke(funcIdx, args) {
        const bodyIdx = this.module.codeIndexOf(funcIdx);
        if (bodyIdx < 0 || bodyIdx >= this.module.bodies.length) {
            throw new Error(`函数索引越界: #${funcIdx}`);
        }
        const type = this.module.funcType(funcIdx);
        if (type !== null) {
            if (type.paramCount !== args.length) {
                throw new Error(`函数 #${funcIdx} 需要 ${type.paramCount} 个参数，实际传入 ${args.length} 个`);
            }
            for (const param of type.params){
                this.module.requireI32(param, `函数 #${funcIdx} 的参数类型`);
            }
            if (type.resultCount > 1) {
                throw new Error(`函数 #${funcIdx} 有 ${type.resultCount} 个返回值，当前仅支持 0 或 1 个`);
            }
            for (const result of type.results){
                this.module.requireI32(result, `函数 #${funcIdx} 的返回类型`);
            }
        }
        const extraTypes = this.module.extraLocalTypes[bodyIdx] ?? [];
        const locals = new Array(args.length + extraTypes.length).fill(0);
        for(let i = 0; i < args.length; i++)locals[i] = args[i];
        for(let i = 0; i < extraTypes.length; i++){
            if (extraTypes[i] === I64) {
                locals[args.length + i] = 0n;
            }
        }
        this.steps = 0;
        return this.invokeBody(funcIdx, bodyIdx, locals, 0);
    }
    invokeBody(funcIdx, bodyIdx, locals, callDepth) {
        if (callDepth > MAX_CALL_DEPTH) {
            throw new WasmTrapError("call stack exhausted");
        }
        const { ops, imms, arities, tables } = this.decodeAll(this.module.bodies[bodyIdx]);
        const matchEnd = new Array(ops.length).fill(-1);
        const matchElse = new Array(ops.length).fill(-1);
        const open = [];
        for(let i = 0; i < ops.length; i++){
            const op = ops[i];
            if (op === 0x02 || op === 0x03 || op === 0x04) {
                open.push(i);
            } else if (op === 0x05) {
                if (open.length > 0) matchElse[open[open.length - 1]] = i;
            } else if (op === 0x0b) {
                if (open.length > 0) {
                    const opener = open.pop();
                    matchEnd[opener] = i;
                }
            }
        }
        const type = this.module.funcType(funcIdx);
        const resultArity = type !== null ? type.resultCount : 0;
        const stack = [];
        const frames = [];
        frames.push({
            kind: FRAME_FUNCTION,
            startIdx: -1,
            elseIdx: -1,
            endIdx: ops.length,
            arity: resultArity,
            height: 0
        });
        const push = (value)=>{
            stack.push(value);
        };
        const pop = ()=>{
            if (stack.length === 0) {
                throw new Error(`函数 #${funcIdx} 的操作数栈下溢`);
            }
            return stack.pop();
        };
        const truncate = (height)=>{
            while(stack.length > height)stack.pop();
        };
        const takeTop = (count)=>{
            const values = new Array(count);
            for(let i = count - 1; i >= 0; i--)values[i] = pop();
            return values;
        };
        const normalize = (height, arity)=>{
            if (stack.length === height + arity) return;
            const values = takeTop(arity);
            truncate(height);
            for (const value of values)push(value);
        };
        const callFunction = (callee, expected)=>{
            const calleeType = this.module.funcType(callee);
            if (calleeType === null) {
                throw new Error(`缺少函数 #${callee} 的签名`);
            }
            if (expected !== null && !sameFuncType(expected, calleeType)) {
                throw new WasmTrapError("indirect call type mismatch");
            }
            if (callee < this.module.numImportedFuncs) {
                if (calleeType.paramCount === HOST_PARAM_COUNT && calleeType.resultCount === 0) {
                    const valueLen = pop();
                    const valuePtr = pop();
                    const ckeyLen = pop();
                    const ckeyPtr = pop();
                    this.host(ckeyPtr, ckeyLen, valuePtr, valueLen);
                    return;
                }
                if (calleeType.paramCount === 3 && calleeType.resultCount === 1) {
                    if (this.v6 === undefined) {
                        throw new Error(`导入函数 #${callee} 需要 v6 回调，当前调用未提供`);
                    }
                    const value = pop();
                    const state = pop();
                    const index = pop();
                    push(this.v6.hulj(index, state, value) | 0);
                    return;
                }
                if (calleeType.paramCount === 2 && calleeType.resultCount === 1) {
                    const second = pop();
                    const first = pop();
                    if (this.v6 !== undefined) {
                        push(this.v6.xugo(first, second) | 0);
                        return;
                    }
                    if (this.step === undefined) {
                        throw new Error(`导入函数 #${callee} 需要 env.step 回调，当前调用未提供`);
                    }
                    push(this.step(first, second) | 0);
                    return;
                }
                throw new Error(`不支持的导入函数 #${callee}：仅支持 auth(4 参)、v5 step(2 参) 与 v6 hulj(3 参)/xugo(2 参)`);
            }
            const calleeBodyIdx = this.module.codeIndexOf(callee);
            if (calleeBodyIdx < 0 || calleeBodyIdx >= this.module.bodies.length) {
                throw new Error(`函数索引越界: #${callee}`);
            }
            for (const param of calleeType.params){
                this.module.requireI32(param, `被调用函数 #${callee} 的参数类型`);
            }
            if (calleeType.resultCount > 1) {
                throw new Error(`被调用函数 #${callee} 有 ${calleeType.resultCount} 个返回值`);
            }
            for (const result of calleeType.results){
                this.module.requireI32(result, `被调用函数 #${callee} 的返回类型`);
            }
            const argv = new Array(calleeType.paramCount);
            for(let i = argv.length - 1; i >= 0; i--)argv[i] = pop();
            const extraTypes = this.module.extraLocalTypes[calleeBodyIdx] ?? [];
            const calleeLocals = new Array(argv.length + extraTypes.length).fill(0);
            for(let i = 0; i < argv.length; i++){
                calleeLocals[i] = argv[i];
            }
            for(let i = 0; i < extraTypes.length; i++){
                if (extraTypes[i] === I64) {
                    calleeLocals[argv.length + i] = 0n;
                }
            }
            const results = this.invokeBody(callee, calleeBodyIdx, calleeLocals, callDepth + 1);
            for (const value of results)push(value);
        };
        const binary = (op)=>{
            const y = pop();
            const x = pop();
            push(op(x, y));
        };
        const compare = (predicate)=>{
            const y = pop();
            const x = pop();
            push(predicate(x, y) ? 1 : 0);
        };
        const localGet = (index)=>{
            if (index < 0 || index >= locals.length) {
                throw new Error(`函数 #${funcIdx} 的局部变量索引越界: #${index}`);
            }
            return locals[index];
        };
        const localSet = (index, value)=>{
            if (index < 0 || index >= locals.length) {
                throw new Error(`函数 #${funcIdx} 的局部变量索引越界: #${index}`);
            }
            locals[index] = value;
        };
        const doBranch = (depth)=>{
            const targetIdx = frames.length - 1 - depth;
            if (targetIdx < 0) throw new WasmTrapError(`非法的分支深度 ${depth}`);
            const target = frames[targetIdx];
            const values = takeTop(target.arity);
            truncate(target.height);
            for (const value of values)push(value);
            if (target.kind === FRAME_FUNCTION) {
                return ops.length;
            }
            if (target.kind === FRAME_LOOP) {
                while(frames.length > targetIdx + 1)frames.pop();
                return target.startIdx + 1;
            }
            while(frames.length > targetIdx)frames.pop();
            return target.endIdx + 1;
        };
        let pc = 0;
        mainLoop: while(pc < ops.length){
            this.steps++;
            if (this.steps > this.maxSteps) {
                throw new WasmTrapError(`执行步数超过上限 ${this.maxSteps}，疑似异常 wasm 死循环`);
            }
            const op = ops[pc];
            switch(op){
                case 0x00:
                    throw new WasmTrapError("unreachable");
                case 0x01:
                    break;
                case 0x02:
                    frames.push({
                        kind: FRAME_BLOCK,
                        startIdx: pc,
                        elseIdx: -1,
                        endIdx: matchEnd[pc],
                        arity: arities[pc],
                        height: stack.length
                    });
                    break;
                case 0x03:
                    frames.push({
                        kind: FRAME_LOOP,
                        startIdx: pc,
                        elseIdx: -1,
                        endIdx: matchEnd[pc],
                        arity: 0,
                        height: stack.length
                    });
                    break;
                case 0x04:
                    {
                        const cond = pop();
                        const height = stack.length;
                        if (cond !== 0) {
                            frames.push({
                                kind: FRAME_IF,
                                startIdx: pc,
                                elseIdx: matchElse[pc],
                                endIdx: matchEnd[pc],
                                arity: arities[pc],
                                height
                            });
                        } else if (matchElse[pc] >= 0) {
                            frames.push({
                                kind: FRAME_IF,
                                startIdx: pc,
                                elseIdx: matchElse[pc],
                                endIdx: matchEnd[pc],
                                arity: arities[pc],
                                height
                            });
                            pc = matchElse[pc];
                        } else {
                            pc = matchEnd[pc];
                        }
                        break;
                    }
                case 0x05:
                    {
                        const frame = frames.pop();
                        normalize(frame.height, frame.arity);
                        pc = frame.endIdx;
                        break;
                    }
                case 0x0b:
                    {
                        if (frames.length === 1) break mainLoop;
                        const frame = frames.pop();
                        normalize(frame.height, frame.arity);
                        break;
                    }
                case 0x0c:
                    pc = doBranch(imms[pc]);
                    continue;
                case 0x0d:
                    if (pop() !== 0) {
                        pc = doBranch(imms[pc]);
                        continue;
                    }
                    break;
                case 0x0e:
                    {
                        const targets = tables[imms[pc]];
                        if (targets === undefined) throw new Error("缺少 br_table 目标表");
                        const index = pop() >>> 0;
                        const depth = index < targets.length - 1 ? targets[index] : targets[targets.length - 1];
                        pc = doBranch(depth);
                        continue;
                    }
                case 0x0f:
                    pc = ops.length;
                    continue;
                case 0x10:
                    callFunction(imms[pc], null);
                    break;
                case 0x11:
                    {
                        const expected = this.module.types[imms[pc]];
                        if (expected === undefined) {
                            throw new Error(`间接调用缺少类型 #${imms[pc]}`);
                        }
                        const callee = this.module.tableEntry(pop());
                        if (callee === null) {
                            throw new WasmTrapError("undefined element");
                        }
                        callFunction(callee, expected);
                        break;
                    }
                case 0x1a:
                    pop();
                    break;
                case 0x1b:
                    {
                        const cond = pop();
                        const second = pop();
                        const first = pop();
                        push(cond !== 0 ? first : second);
                        break;
                    }
                case 0x20:
                    push(localGet(imms[pc]));
                    break;
                case 0x21:
                    localSet(imms[pc], pop());
                    break;
                case 0x22:
                    {
                        const value = pop();
                        localSet(imms[pc], value);
                        push(value);
                        break;
                    }
                case 0x23:
                    {
                        const value = this.module.globals[imms[pc]];
                        if (value === undefined) {
                            throw new Error(`全局变量索引越界: #${imms[pc]}`);
                        }
                        push(value);
                        break;
                    }
                case 0x24:
                    {
                        if (imms[pc] >= this.module.globals.length) {
                            throw new Error(`全局变量索引越界: #${imms[pc]}`);
                        }
                        const value = pop();
                        this.module.globals[imms[pc]] = typeof value === "bigint" ? value : value | 0;
                        break;
                    }
                case 0x28:
                    push(this.loadInt32(this.effectiveAddress(pop(), imms[pc])));
                    break;
                case 0x2c:
                    push(this.loadInt8Signed(this.effectiveAddress(pop(), imms[pc])));
                    break;
                case 0x2d:
                    push(this.loadUnsigned8(this.effectiveAddress(pop(), imms[pc])));
                    break;
                case 0x2e:
                    push(this.loadInt16Signed(this.effectiveAddress(pop(), imms[pc])));
                    break;
                case 0x2f:
                    push(this.loadInt16Unsigned(this.effectiveAddress(pop(), imms[pc])));
                    break;
                case 0x36:
                    {
                        const value = pop();
                        this.storeInt32(this.effectiveAddress(pop(), imms[pc]), value);
                        break;
                    }
                case 0x3a:
                    {
                        const value = pop();
                        this.store8(this.effectiveAddress(pop(), imms[pc]), value);
                        break;
                    }
                case 0x3b:
                    {
                        const value = pop();
                        this.storeInt16(this.effectiveAddress(pop(), imms[pc]), value);
                        break;
                    }
                case 0x3f:
                    push(this.module.memory.length / MEMORY_PAGE_SIZE | 0);
                    break;
                case 0x40:
                    {
                        const delta = pop() >>> 0;
                        const pages = this.module.memory.length / MEMORY_PAGE_SIZE | 0;
                        if (delta === 0) {
                            push(pages);
                            break;
                        }
                        if (pages + delta > MAX_MEMORY_PAGES) {
                            push(-1);
                            break;
                        }
                        const grown = new Uint8Array((pages + delta) * MEMORY_PAGE_SIZE);
                        grown.set(this.module.memory);
                        this.module.memory = grown;
                        push(pages);
                        break;
                    }
                case 0x41:
                    push(imms[pc]);
                    break;
                case 0x45:
                    push(pop() === 0 ? 1 : 0);
                    break;
                case 0x46:
                    compare((x, y)=>x === y);
                    break;
                case 0x47:
                    compare((x, y)=>x !== y);
                    break;
                case 0x48:
                    compare((x, y)=>x < y);
                    break;
                case 0x49:
                    compare((x, y)=>x >>> 0 < y >>> 0);
                    break;
                case 0x4a:
                    compare((x, y)=>x > y);
                    break;
                case 0x4b:
                    compare((x, y)=>x >>> 0 > y >>> 0);
                    break;
                case 0x4c:
                    compare((x, y)=>x <= y);
                    break;
                case 0x4d:
                    compare((x, y)=>x >>> 0 <= y >>> 0);
                    break;
                case 0x4e:
                    compare((x, y)=>x >= y);
                    break;
                case 0x4f:
                    compare((x, y)=>x >>> 0 >= y >>> 0);
                    break;
                case 0x67:
                    push(Math.clz32(pop()));
                    break;
                case 0x68:
                    push(countTrailingZeros32(pop()));
                    break;
                case 0x69:
                    push(countOneBits32(pop()));
                    break;
                case 0x71:
                    binary((x, y)=>x & y);
                    break;
                case 0x72:
                    binary((x, y)=>x | y);
                    break;
                case 0x73:
                    binary((x, y)=>x ^ y);
                    break;
                case 0x74:
                    binary((x, y)=>x << (y & 31));
                    break;
                case 0x75:
                    binary((x, y)=>x >> (y & 31));
                    break;
                case 0x76:
                    binary((x, y)=>x >>> (y & 31) | 0);
                    break;
                case 0x77:
                    binary(rotateLeft32);
                    break;
                case 0x78:
                    binary(rotateRight32);
                    break;
                case 0x6a:
                    binary((x, y)=>x + y | 0);
                    break;
                case 0x6b:
                    binary((x, y)=>x - y | 0);
                    break;
                case 0x6c:
                    binary((x, y)=>Math.imul(x, y));
                    break;
                case 0x6d:
                    binary(divideSigned);
                    break;
                case 0x6e:
                    binary(divideUnsigned);
                    break;
                case 0x6f:
                    binary(remainderSigned);
                    break;
                case 0x70:
                    binary(remainderUnsigned);
                    break;
                case 0x42:
                    push(imms[pc]);
                    break;
                case 0x7c:
                    {
                        const y = pop();
                        const x = pop();
                        push(x + y);
                        break;
                    }
                case 0x7e:
                    {
                        const y = pop();
                        const x = pop();
                        push(x * y);
                        break;
                    }
                case 0x85:
                    {
                        const y = pop();
                        const x = pop();
                        push(x ^ y);
                        break;
                    }
                case 0x89:
                    {
                        const y = pop();
                        const x = pop();
                        const u = BigInt.asUintN(64, x);
                        const s = y & 63n;
                        const rotated = s === 0n ? u : u << s | u >> 64n - s;
                        push(BigInt.asIntN(64, rotated));
                        break;
                    }
                case 0x8a:
                    {
                        const y = pop();
                        const x = pop();
                        const u = BigInt.asUintN(64, x);
                        const s = y & 63n;
                        const rotated = s === 0n ? u : u >> s | u << 64n - s;
                        push(BigInt.asIntN(64, rotated));
                        break;
                    }
                case 0xa7:
                    {
                        const value = pop();
                        push(Number(BigInt.asIntN(32, value)) | 0);
                        break;
                    }
                case 0xac:
                    {
                        const value = pop();
                        push(BigInt(value | 0));
                        break;
                    }
                case 0xad:
                    {
                        const value = pop();
                        push(BigInt(value >>> 0));
                        break;
                    }
                case 0xc0:
                    push(pop() << 24 >> 24);
                    break;
                case 0xc1:
                    push(pop() << 16 >> 16);
                    break;
                default:
                    throw new Error(`不支持的 Wasm 指令 0x${hex(op)}`);
            }
            pc++;
        }
        const rootFrame = frames[0];
        normalize(rootFrame.height, rootFrame.arity);
        const results = new Array(resultArity);
        for(let i = 0; i < resultArity; i++){
            if (i >= stack.length) {
                throw new Error(`函数 #${funcIdx} 的返回值不足：需要 ${resultArity} 个`);
            }
            results[i] = stack[i];
        }
        return results;
    }
    decodeAll(body) {
        const reader = new Reader(body);
        const ops = [];
        const imms = [];
        const arities = [];
        const tables = [];
        while(!reader.eof()){
            const opPos = reader.pos;
            const op = reader.u8();
            let arity = 0;
            let imm = 0;
            switch(op){
                case 0x41:
                    imm = reader.s32();
                    break;
                case 0x42:
                    imm = reader.s64();
                    break;
                case 0x0e:
                    {
                        const count = reader.u32();
                        const targets = [];
                        for(let i = 0; i <= count; i++)targets.push(reader.u32());
                        imm = tables.length;
                        tables.push(targets);
                        break;
                    }
                case 0x20:
                case 0x21:
                case 0x22:
                case 0x23:
                case 0x24:
                case 0x10:
                case 0x0c:
                case 0x0d:
                    imm = reader.u32();
                    break;
                case 0x02:
                case 0x03:
                case 0x04:
                    imm = reader.s33();
                    arity = this.module.blockArity(imm);
                    break;
                case 0x11:
                    {
                        imm = reader.u32();
                        const tableIdx = reader.u32();
                        if (tableIdx !== 0) {
                            throw new Error(`不支持的间接调用表索引 #${tableIdx}`);
                        }
                        break;
                    }
                case 0x3f:
                case 0x40:
                    reader.u8();
                    break;
                case 0x28:
                case 0x2c:
                case 0x2d:
                case 0x2e:
                case 0x2f:
                case 0x36:
                case 0x3a:
                case 0x3b:
                    reader.u32();
                    imm = reader.u32();
                    break;
                case 0x00:
                case 0x01:
                case 0x05:
                case 0x0b:
                case 0x0f:
                case 0x1a:
                case 0x1b:
                case 0xc0:
                case 0xc1:
                    break;
                default:
                    if (op >= 0x45 && op <= 0x4f || op >= 0x67 && op <= 0x78 || op === 0x7c || op === 0x7e || op === 0x85 || op === 0x89 || op === 0x8a || op === 0xa7 || op === 0xac || op === 0xad) {
                        break;
                    }
                    throw this.unsupported(op, opPos);
            }
            ops.push(op);
            imms.push(imm);
            arities.push(arity);
        }
        return {
            ops,
            imms,
            arities,
            tables
        };
    }
    unsupported(op, offset) {
        const name = describeInstruction(op);
        const label = name.length === 0 ? "" : ` (${name})`;
        return new Error(`不支持的 Wasm 指令 0x${hex(op)}${label}，函数体偏移 ${offset}。` + "当前引擎已支持 i32 数值指令、i32 读写、memory.size/grow、call 与 call_indirect；" + "i64 / f32 / f64 / 64 位访存 / br_table 尚未实现。");
    }
    effectiveAddress(base, offset) {
        return (base >>> 0) + (offset >>> 0);
    }
    loadUnsigned8(address) {
        if (address < 0 || address >= this.module.memory.length) {
            throw new WasmTrapError("out of bounds memory access");
        }
        return this.module.memory[address] & 0xff;
    }
    store8(address, value) {
        if (address < 0 || address >= this.module.memory.length) {
            throw new WasmTrapError("out of bounds memory access");
        }
        this.module.memory[address] = value & 0xff;
    }
    requireRange(address, length) {
        if (address < 0 || address + length > this.module.memory.length) {
            throw new WasmTrapError("out of bounds memory access");
        }
    }
    loadInt8Signed(address) {
        return this.loadUnsigned8(address) << 24 >> 24;
    }
    loadInt16Unsigned(address) {
        this.requireRange(address, 2);
        const memory = this.module.memory;
        return memory[address] | memory[address + 1] << 8;
    }
    loadInt16Signed(address) {
        return this.loadInt16Unsigned(address) << 16 >> 16;
    }
    loadInt32(address) {
        this.requireRange(address, 4);
        const memory = this.module.memory;
        return memory[address] | memory[address + 1] << 8 | memory[address + 2] << 16 | memory[address + 3] << 24 | 0;
    }
    storeInt16(address, value) {
        this.requireRange(address, 2);
        const memory = this.module.memory;
        memory[address] = value & 0xff;
        memory[address + 1] = value >>> 8 & 0xff;
    }
    storeInt32(address, value) {
        this.requireRange(address, 4);
        const memory = this.module.memory;
        memory[address] = value & 0xff;
        memory[address + 1] = value >>> 8 & 0xff;
        memory[address + 2] = value >>> 16 & 0xff;
        memory[address + 3] = value >>> 24 & 0xff;
    }
}
function run(module, hash, host, step, v6, runIndex) {
    const interpreter = new MiniInterpreter(module, host, MAX_STEPS, step, v6);
    const runIdx = runIndex ?? (module.runFuncIdx >= 0 ? module.runFuncIdx : module.numImportedFuncs);
    if (module.startFuncIdx >= 0) {
        interpreter.invoke(module.startFuncIdx, []);
    }
    return interpreter.run(runIdx, hash);
}
function sameFuncType(a, b) {
    if (a.paramCount !== b.paramCount || a.resultCount !== b.resultCount) {
        return false;
    }
    for(let i = 0; i < a.params.length; i++){
        if (a.params[i] !== b.params[i]) return false;
    }
    for(let i = 0; i < a.results.length; i++){
        if (a.results[i] !== b.results[i]) return false;
    }
    return true;
}
function rotateLeft32(x, y) {
    const shift = y & 31;
    return x << shift | x >>> 32 - shift;
}
function rotateRight32(x, y) {
    const shift = y & 31;
    return x >>> shift | x << 32 - shift;
}
function countTrailingZeros32(x) {
    if (x === 0) return 32;
    return 31 - Math.clz32(x & -x);
}
function countOneBits32(x) {
    let value = x >>> 0;
    let count = 0;
    while(value !== 0){
        value &= value - 1;
        count++;
    }
    return count;
}
function divideSigned(x, y) {
    if (y === 0) throw new WasmTrapError("integer divide by zero");
    if (x === -2147483648 && y === -1) {
        throw new WasmTrapError("integer overflow");
    }
    return x / y | 0;
}
function divideUnsigned(x, y) {
    if (y === 0) throw new WasmTrapError("integer divide by zero");
    return Math.floor((x >>> 0) / (y >>> 0)) | 0;
}
function remainderSigned(x, y) {
    if (y === 0) throw new WasmTrapError("integer divide by zero");
    return x % y | 0;
}
function remainderUnsigned(x, y) {
    if (y === 0) throw new WasmTrapError("integer divide by zero");
    return (x >>> 0) % (y >>> 0) | 0;
}
function hex(value) {
    return (value & 0xff).toString(16).padStart(2, "0");
}
function describeInstruction(op) {
    switch(op){
        case 0x0e:
            return "br_table";
        case 0x3c:
        case 0x3d:
        case 0x3e:
            return "i64.store8/16/32";
        case 0x3f:
            return "memory.size";
        case 0x40:
            return "memory.grow";
        case 0x42:
            return "i64.const";
        case 0x43:
            return "f32.const";
        case 0x44:
            return "f64.const";
        case 0xd0:
        case 0xd1:
        case 0xd2:
            return "引用类型指令";
        case 0xfc:
            return "0xFC 前缀扩展指令（饱和转换 / bulk memory）";
        default:
            break;
    }
    if (op >= 0x29 && op <= 0x35 || op >= 0x37 && op <= 0x39) {
        return "i64 / f32 / f64 访存";
    }
    if (op >= 0x50 && op <= 0x66) return "i64 / f32 / f64 比较";
    if (op >= 0x79 && op <= 0x8a) return "i64 运算";
    if (op >= 0x8b && op <= 0xa6) return "f32 / f64 运算";
    if (op >= 0xa7 && op <= 0xbf) return "数值类型转换";
    if (op >= 0xc2 && op <= 0xc4) return "i64 符号扩展";
    return "";
}

return { MiniInterpreter, WasmTrapError, run };
})();
__mods["./v6.ts"] = (function() {
const BINARY_PREC = {
    "||": 1,
    "&&": 2,
    "|": 3,
    "^": 4,
    "&": 5,
    "==": 6,
    "!=": 6,
    "===": 6,
    "!==": 6,
    "<": 7,
    ">": 7,
    "<=": 7,
    ">=": 7,
    "<<": 8,
    ">>": 8,
    ">>>": 8,
    "+": 9,
    "-": 9,
    "*": 10,
    "/": 10,
    "%": 10
};
function tokenize(source) {
    const tokens = [];
    let i = 0;
    while(i < source.length){
        const ch = source[i];
        if (/\s/.test(ch)) {
            i += 1;
            continue;
        }
        if (ch === '"' || ch === "'") {
            let value = "";
            i += 1;
            while(i < source.length && source[i] !== ch){
                if (source[i] === "\\") {
                    i += 1;
                    value += source[i] ?? "";
                } else {
                    value += source[i];
                }
                i += 1;
            }
            i += 1;
            tokens.push({
                kind: "str",
                value
            });
            continue;
        }
        if (/[0-9]/.test(ch)) {
            let end = i;
            if (source.startsWith("0x", i) || source.startsWith("0X", i)) {
                end = i + 2;
                while(/[0-9a-fA-F]/.test(source[end] ?? ""))end += 1;
            } else {
                while(/[0-9.]/.test(source[end] ?? ""))end += 1;
            }
            tokens.push({
                kind: "num",
                value: source.slice(i, end)
            });
            i = end;
            continue;
        }
        if (/[A-Za-z_$]/.test(ch)) {
            let end = i + 1;
            while(/[\w$]/.test(source[end] ?? ""))end += 1;
            tokens.push({
                kind: "id",
                value: source.slice(i, end)
            });
            i = end;
            continue;
        }
        let matched = false;
        for (const op of [
            "===",
            "!==",
            ">>>",
            "==",
            "!=",
            "<=",
            ">=",
            "&&",
            "||",
            "<<",
            ">>"
        ]){
            if (source.startsWith(op, i)) {
                tokens.push({
                    kind: "op",
                    value: op
                });
                i += op.length;
                matched = true;
                break;
            }
        }
        if (matched) continue;
        tokens.push({
            kind: "op",
            value: ch
        });
        i += 1;
    }
    return tokens;
}
function applyBinary(operator, left, right) {
    const x = left;
    const y = right;
    switch(operator){
        case "+":
            return left + right;
        case "-":
            return x - y;
        case "*":
            return x * y;
        case "/":
            return x / y;
        case "%":
            return x % y;
        case "<<":
            return x << y;
        case ">>":
            return x >> y;
        case ">>>":
            return x >>> y;
        case "&":
            return x & y;
        case "|":
            return x | y;
        case "^":
            return x ^ y;
        case "<":
            return x < y;
        case ">":
            return x > y;
        case "<=":
            return x <= y;
        case ">=":
            return x >= y;
        case "==":
            return left == right;
        case "!=":
            return left != right;
        case "===":
            return left === right;
        case "!==":
            return left !== right;
        case "&&":
            return left && right;
        case "||":
            return left || right;
        default:
            throw new Error(`不支持的运算符 ${operator}`);
    }
}
class ExprEvaluator {
    pos = 0;
    tokens;
    env;
    constructor(tokens, env){
        this.tokens = tokens;
        this.env = env;
    }
    evaluate() {
        const value = this.expression(1);
        if (this.pos !== this.tokens.length) {
            throw new Error("表达式未完全解析");
        }
        return value;
    }
    peek() {
        return this.tokens[this.pos];
    }
    isOp(value) {
        const token = this.peek();
        return token?.kind === "op" && token.value === value;
    }
    take() {
        const token = this.tokens[this.pos];
        if (token === undefined) throw new Error("表达式意外结束");
        this.pos += 1;
        return token;
    }
    expression(minPrec) {
        let left = this.unary();
        for(;;){
            const token = this.peek();
            if (token === undefined || token.kind !== "op") break;
            const prec = BINARY_PREC[token.value];
            if (prec === undefined || prec < minPrec) break;
            this.pos += 1;
            const right = this.expression(prec + 1);
            left = applyBinary(token.value, left, right);
        }
        return left;
    }
    unary() {
        const token = this.peek();
        if (token?.kind === "op" && (token.value === "!" || token.value === "~" || token.value === "-" || token.value === "+")) {
            this.pos += 1;
            const value = this.unary();
            if (token.value === "!") return !value;
            if (token.value === "~") return ~Number(value);
            if (token.value === "-") return -Number(value);
            return +Number(value);
        }
        return this.postfix();
    }
    postfix() {
        let value = this.primary();
        for(;;){
            const token = this.peek();
            if (token?.kind !== "op") break;
            if (token.value === "(") {
                this.pos += 1;
                const args = [];
                if (!this.isOp(")")) {
                    for(;;){
                        args.push(this.expression(1));
                        if (this.isOp(",")) {
                            this.pos += 1;
                            continue;
                        }
                        break;
                    }
                }
                if (!this.isOp(")")) throw new Error("函数调用缺少右括号");
                this.pos += 1;
                if (typeof value !== "function") throw new Error("调用了非函数值");
                value = value(...args);
                continue;
            }
            if (token.value === "[") {
                this.pos += 1;
                const index = Number(this.expression(1));
                if (!this.isOp("]")) throw new Error("下标缺少右括号");
                this.pos += 1;
                if (value === null || value === undefined) {
                    throw new Error("对 undefined 取下标");
                }
                value = value[index];
                continue;
            }
            if (token.value === ".") {
                this.pos += 1;
                const name = this.take();
                if (name.kind !== "id") throw new Error("成员访问缺少属性名");
                if (value === null || value === undefined) {
                    throw new Error(`对 undefined 读取属性 ${name.value}`);
                }
                value = value[name.value];
                continue;
            }
            break;
        }
        return value;
    }
    primary() {
        const token = this.take();
        if (token.kind === "num") return Number(token.value);
        if (token.kind === "str") return token.value;
        if (token.kind === "id") {
            if (!(token.value in this.env)) {
                throw new Error(`未知标识符 ${token.value}`);
            }
            return this.env[token.value];
        }
        if (token.value === "(") {
            const value = this.expression(1);
            if (!this.isOp(")")) throw new Error("括号未闭合");
            this.pos += 1;
            return value;
        }
        throw new Error(`不支持的表达式记号 ${token.value}`);
    }
}
function evaluateExpression(source, env) {
    return new ExprEvaluator(tokenize(source.trim()), env).evaluate();
}
class ReturnSignal {
    value;
    constructor(value){
        this.value = value;
    }
}
function splitTopLevel(text, separator) {
    const parts = [];
    let depth = 0;
    let quote = null;
    let start = 0;
    for(let i = 0; i < text.length; i += 1){
        const ch = text[i];
        if (quote !== null) {
            if (ch === "\\") i += 1;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            continue;
        }
        if (ch === "(" || ch === "[" || ch === "{") depth += 1;
        else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
        else if (ch === separator && depth === 0) {
            parts.push(text.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(text.slice(start));
    return parts;
}
function topLevelAssignment(text) {
    let depth = 0;
    let quote = null;
    for(let i = 0; i < text.length; i += 1){
        const ch = text[i];
        if (quote !== null) {
            if (ch === "\\") i += 1;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            continue;
        }
        if (ch === "(" || ch === "[" || ch === "{") depth += 1;
        else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
        else if (ch === "=" && depth === 0) {
            const prev = text[i - 1] ?? "";
            const next = text[i + 1] ?? "";
            if (next === "=" || next === ">" || prev === "=" || prev === "!" || prev === "<" || prev === ">") {
                continue;
            }
            return i;
        }
    }
    return -1;
}
function readBlock(source, openBrace) {
    let depth = 0;
    let quote = null;
    for(let i = openBrace; i < source.length; i += 1){
        const ch = source[i];
        if (quote !== null) {
            if (ch === "\\") i += 1;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            continue;
        }
        if (ch === "{") depth += 1;
        else if (ch === "}") {
            depth -= 1;
            if (depth === 0) return source.slice(openBrace + 1, i);
        }
    }
    throw new Error("花括号未闭合");
}
function runStatements(body, env) {
    for (const raw of splitTopLevel(body, ";")){
        const statement = raw.trim();
        if (statement.length === 0) continue;
        if (statement.startsWith("var ")) {
            for (const declarator of splitTopLevel(statement.slice(4), ",")){
                const part = declarator.trim();
                if (part.length === 0) continue;
                const eq = topLevelAssignment(part);
                if (eq < 0) {
                    env[part] = undefined;
                    continue;
                }
                const name = part.slice(0, eq).trim();
                env[name] = evaluateExpression(part.slice(eq + 1), env);
            }
            continue;
        }
        if (statement.startsWith("return")) {
            throw new ReturnSignal(evaluateExpression(statement.slice(6).replace(/^\s+/, ""), env));
        }
        const eq = topLevelAssignment(statement);
        if (eq >= 0) {
            const target = statement.slice(0, eq).trim();
            if (!/^[A-Za-z_$][\w$]*$/.test(target)) {
                throw new Error(`不支持的赋值目标：${target}`);
            }
            env[target] = evaluateExpression(statement.slice(eq + 1), env);
            continue;
        }
        evaluateExpression(statement, env);
    }
}
function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
const DECODER_HEAD = /function\s+([A-Za-z_$][\w$]*)\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*if\s*\(\s*([A-Za-z_$][\w$]*)\s*\[\s*\2\s*\]\s*!==\s*undefined\s*\)\s*return\s*\3\s*\[\s*\2\s*\]\s*;\s*var\s+[A-Za-z_$][\w$]*\s*=\s*[A-Za-z_$][\w$]*\.atob\(/;
function findDecoder(js) {
    const head = DECODER_HEAD.exec(js);
    if (head === null) throw new Error("未找到结构化的字符串解码函数");
    const name = head[1];
    const param = head[2];
    const cacheName = head[3];
    const openBrace = js.indexOf("{", head.index);
    const body = readBlock(js, openBrace);
    const decoder = {
        name,
        param,
        strings: [],
        body
    };
    const tableMatch = new RegExp(`\\.atob\\(\\s*([A-Za-z_$][\\w$]*)\\s*\\[\\s*${escapeRegExp(param)}\\s*\\]`).exec(body);
    if (tableMatch === null) throw new Error("未找到字符串表的变量名");
    const tableName = tableMatch[1];
    const maskMatch = new RegExp(`\\(\\s*(\\d+)\\s*\\+\\s*${escapeRegExp(param)}\\s*\\*\\s*(\\d+)\\s*\\)\\s*&\\s*255`).exec(body);
    const stepMatch = /[\w$]+\s*=\s*\(\s*[\w$]+\s*\+\s*(\d+)\s*\)\s*&\s*255/.exec(body);
    if (maskMatch === null || stepMatch === null) {
        throw new Error("未解析到字符串表的 XOR 参数");
    }
    const base = Number(maskMatch[1]);
    const indexStep = Number(maskMatch[2]);
    const byteStep = Number(stepMatch[1]);
    const literal = new RegExp(`var\\s+${escapeRegExp(tableName)}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*,\\s*${escapeRegExp(cacheName)}\\s*=\\s*\\[\\s*\\]`).exec(js);
    if (literal === null) throw new Error("未找到字符串表字面量");
    const encoded = [
        ...literal[1].matchAll(/'([^']*)'/g)
    ].map((item)=>item[1]);
    if (encoded.length === 0) throw new Error("字符串表为空");
    decoder.strings = encoded.map((value, index)=>{
        const raw = atob(value);
        let mask = base + index * indexStep & 0xff;
        let out = "";
        for(let i = 0; i < raw.length; i += 1){
            out += String.fromCharCode((raw.charCodeAt(i) ^ mask) & 0xff);
            mask = mask + byteStep & 0xff;
        }
        return out;
    });
    return decoder;
}
function isV6Script(js) {
    return DECODER_HEAD.test(js);
}
function findKArray(js) {
    const match = /\bvar\s+([A-Za-z_$][\w$]*)\s*=\s*new Array\(\s*5\s*\)/.exec(js);
    if (match === null) throw new Error("未找到长度 5 的指纹数组");
    return match[1];
}
function parseColor(css) {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim());
    if (hex === null) throw new Error(`画布颜色格式不支持：${css}`);
    const digits = hex[1];
    if (digits.length === 3) {
        return [
            Number.parseInt(`${digits[0]}${digits[0]}`, 16),
            Number.parseInt(`${digits[1]}${digits[1]}`, 16),
            Number.parseInt(`${digits[2]}${digits[2]}`, 16),
            255
        ];
    }
    const value = Number.parseInt(digits, 16);
    return [
        value >> 16 & 0xff,
        value >> 8 & 0xff,
        value & 0xff,
        255
    ];
}
function paintRect(pixels, width, height, matrix, color, [x, y, w, h]) {
    const [a, b, c, d, e, f] = matrix;
    const det = a * d - b * c;
    if (det === 0) return;
    for(let py = 0; py < height; py += 1){
        for(let px = 0; px < width; px += 1){
            const dx = px + 0.5;
            const dy = py + 0.5;
            const ux = (d * (dx - e) - c * (dy - f)) / det;
            const uy = (-b * (dx - e) + a * (dy - f)) / det;
            if (ux < x || ux >= x + w || uy < y || uy >= y + h) continue;
            const offset = (py * width + px) * 4;
            pixels[offset] = color[0];
            pixels[offset + 1] = color[1];
            pixels[offset + 2] = color[2];
            pixels[offset + 3] = color[3];
        }
    }
}
function canvasValue(segment, decoderName, strings) {
    const dec = escapeRegExp(decoderName);
    const ctxMatch = new RegExp(`var\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*[A-Za-z_$][\\w$]*\\s*\\[\\s*${dec}\\s*\\(\\s*(\\d+)\\s*\\)\\s*\\]\\s*\\(\\s*${dec}\\s*\\(\\s*(\\d+)\\s*\\)\\s*\\)`).exec(segment);
    if (ctxMatch === null) throw new Error("未找到 v6+ 的画布上下文");
    const ctx = ctxMatch[1];
    if (strings[Number(ctxMatch[2])] !== "getContext") {
        throw new Error("画布上下文调用不是 getContext");
    }
    const ctxEsc = escapeRegExp(ctx);
    const size = /\.width=(\d+);[\s\S]*?\.height=(\d+)/.exec(segment);
    const width = size === null ? 64 : Number(size[1]);
    const height = size === null ? 64 : Number(size[2]);
    const pixels = new Uint8ClampedArray(width * height * 4);
    let fill = [
        0,
        0,
        0,
        255
    ];
    let matrix = [
        1,
        0,
        0,
        1,
        0,
        0
    ];
    const samples = [];
    const opRe = new RegExp(`${ctxEsc}\\s*\\[\\s*${dec}\\s*\\(\\s*(\\d+)\\s*\\)\\s*\\]\\s*(?:=\\s*${dec}\\s*\\(\\s*(\\d+)\\s*\\)|\\s*\\(([^)]*)\\))`, "g");
    for (const match of segment.matchAll(opRe)){
        const op = strings[Number(match[1])];
        if (match[2] !== undefined) {
            if (op === "fillStyle") fill = parseColor(strings[Number(match[2])]);
            continue;
        }
        const args = match[3].split(",").map((value)=>Number(value.trim()));
        if (args.some((value)=>!Number.isFinite(value))) continue;
        if (op === "fillRect") {
            paintRect(pixels, width, height, matrix, fill, args);
        } else if (op === "setTransform") {
            matrix = args;
        } else if (op === "getImageData") {
            const [x, y] = args;
            const offset = (y * width + x) * 4;
            samples.push([
                pixels[offset],
                pixels[offset + 1],
                pixels[offset + 2],
                pixels[offset + 3]
            ]);
        }
    }
    const sampleVars = [
        ...segment.matchAll(new RegExp(`([A-Za-z_$][\\w$]*)\\s*=\\s*${ctxEsc}\\s*\\[\\s*${dec}\\s*\\(\\s*(\\d+)\\s*\\)\\s*\\]\\s*\\(([^)]*)\\)\\s*\\.data`, "g"))
    ].filter((match)=>strings[Number(match[2])] === "getImageData");
    const redVarMatch = /([A-Za-z_$][\w$]*)\s*=\s*[A-Za-z_$][\w$]*\s*\[\s*0\s*\]\s*;/.exec(segment);
    const redVar = redVarMatch === null ? "" : redVarMatch[1];
    if (samples[0] === undefined || samples[1] === undefined) {
        throw new Error("画布检测缺少 getImageData 取样");
    }
    if (samples[0][3] < 250 || samples[1][3] < 250) {
        return {
            value: 0,
            red: 0,
            redVar
        };
    }
    const env = {
        Math: {
            imul: Math.imul
        },
        [decoderName]: (index)=>strings[index]
    };
    sampleVars.forEach((match, index)=>{
        env[match[1]] = samples[index];
    });
    const returns = [
        ...segment.matchAll(/return\s+([^;]+);/g)
    ].map((match)=>match[1].trim()).filter((expression)=>expression !== "0");
    const formula = returns.at(-1);
    if (formula === undefined) throw new Error("画布检测缺少 return");
    const value = Number(evaluateExpression(formula, env)) | 0;
    return {
        value,
        red: samples[0][0],
        redVar
    };
}
const NODE_CONSTANTS = {
    ELEMENT_NODE: 1,
    ATTRIBUTE_NODE: 2,
    TEXT_NODE: 3,
    CDATA_SECTION_NODE: 4,
    ENTITY_REFERENCE_NODE: 5,
    ENTITY_NODE: 6,
    PROCESSING_INSTRUCTION_NODE: 7,
    COMMENT_NODE: 8,
    DOCUMENT_NODE: 9,
    DOCUMENT_TYPE_NODE: 10,
    DOCUMENT_FRAGMENT_NODE: 11,
    NOTATION_NODE: 12
};
function topLevelQuestion(text) {
    let depth = 0;
    let quote = null;
    for(let i = 0; i < text.length; i += 1){
        const ch = text[i];
        if (quote !== null) {
            if (ch === "\\") i += 1;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            continue;
        }
        if (ch === "(" || ch === "[" || ch === "{") depth += 1;
        else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
        else if (ch === "?" && depth === 0) return i;
    }
    return -1;
}
function ternaryMiddle(expression) {
    const question = topLevelQuestion(expression);
    if (question < 0) return null;
    let depth = 0;
    let quote = null;
    for(let i = question + 1; i < expression.length; i += 1){
        const ch = expression[i];
        if (quote !== null) {
            if (ch === "\\") i += 1;
            else if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            continue;
        }
        if (ch === "(" || ch === "[" || ch === "{") depth += 1;
        else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
        else if (ch === "?" && depth === 0) {} else if (ch === ":" && depth === 0) {
            return expression.slice(question + 1, i);
        }
    }
    return null;
}
function formulaValue(segment, decoderName, strings) {
    const env = {
        Math: {
            imul: Math.imul
        },
        [decoderName]: (index)=>strings[index]
    };
    let expression;
    for (const match of segment.matchAll(/return\s+([^;]+);/g)){
        const candidate = match[1].trim();
        if (candidate.includes("?")) expression = candidate;
    }
    if (expression === undefined) throw new Error("未找到条件表达式");
    const branch = ternaryMiddle(expression) ?? expression;
    const substituted = branch.replace(/[A-Za-z_$][\w$]*\s*\.\s*([A-Z][A-Z0-9_]*_NODE)\b/g, (_whole, name)=>{
        const value = NODE_CONSTANTS[name];
        if (value === undefined) throw new Error(`未知的 Node 常量 ${name}`);
        return String(value);
    });
    return Number(evaluateExpression(substituted, env)) | 0;
}
function parseDeclarations(text) {
    const declarations = [];
    for (const chunk of text.split(";")){
        const index = chunk.indexOf(":");
        if (index < 0) continue;
        const prop = chunk.slice(0, index).trim().toLowerCase();
        let value = chunk.slice(index + 1).trim();
        let important = false;
        if (/!important\s*$/i.test(value)) {
            important = true;
            value = value.replace(/!important\s*$/i, "").trim();
        }
        if (prop.length > 0 && value.length > 0) {
            declarations.push({
                prop,
                value,
                important
            });
        }
    }
    return declarations;
}
function createElement(tag) {
    return {
        tag,
        id: "",
        className: "",
        classes: [],
        attrs: {},
        inline: [],
        children: [],
        parent: null,
        text: ""
    };
}
function parseStyleSheet(text) {
    const rules = [];
    let order = 0;
    for (const chunk of text.split("}")){
        const match = /^([^{]+)\{([^}]*)$/.exec(chunk.trim());
        if (match === null) continue;
        for (const selector of match[1].split(",")){
            rules.push({
                selector: selector.trim(),
                declarations: parseDeclarations(match[2]),
                order: order++
            });
        }
    }
    return rules;
}
function previousSibling(element) {
    const parent = element.parent;
    if (parent === null) return null;
    const index = parent.children.indexOf(element);
    return index > 0 ? parent.children[index - 1] : null;
}
function parseNth(text) {
    const value = text.replace(/\s+/g, "").toLowerCase();
    if (value === "odd") return {
        a: 2,
        b: 1
    };
    if (value === "even") return {
        a: 2,
        b: 0
    };
    if (/^\d+$/.test(value)) return {
        a: 0,
        b: Number(value)
    };
    const match = /^([+-]?\d*)n([+-]\d+)?$/.exec(value);
    if (match === null) return null;
    const aText = match[1];
    const a = aText === "" || aText === "+" ? 1 : aText === "-" ? -1 : Number(aText);
    const b = match[2] === undefined ? 0 : Number(match[2]);
    return {
        a,
        b
    };
}
function parseCompoundSelector(text) {
    let rest = text.trim();
    let tag = null;
    let id = null;
    const classes = [];
    const attributes = [];
    const notSelectors = [];
    const nth = [];
    let firstChild = false;
    let lastChild = false;
    const tagMatch = /^([a-zA-Z][\w-]*)/.exec(rest);
    if (tagMatch !== null) {
        tag = tagMatch[1];
        rest = rest.slice(tagMatch[0].length);
    }
    const readParens = (source, start)=>{
        let depth = 0;
        for(let i = start; i < source.length; i += 1){
            if (source[i] === "(") depth += 1;
            else if (source[i] === ")") {
                depth -= 1;
                if (depth === 0) {
                    return {
                        inner: source.slice(start + 1, i),
                        end: i + 1
                    };
                }
            }
        }
        return null;
    };
    while(rest.length > 0){
        if (rest.startsWith("#")) {
            const match = /^#([\w-]+)/.exec(rest);
            if (match === null) return null;
            id = match[1];
            rest = rest.slice(match[0].length);
            continue;
        }
        if (rest.startsWith(".")) {
            const match = /^\.([\w-]+)/.exec(rest);
            if (match === null) return null;
            classes.push(match[1]);
            rest = rest.slice(match[0].length);
            continue;
        }
        if (rest.startsWith("[")) {
            const close = rest.indexOf("]");
            if (close < 0) return null;
            const inner = rest.slice(1, close).trim();
            const match = /^([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w-]+)))?$/.exec(inner);
            if (match === null) return null;
            attributes.push({
                name: match[1],
                value: match[2] ?? match[3] ?? match[4] ?? null
            });
            rest = rest.slice(close + 1);
            continue;
        }
        if (rest.startsWith(":not(")) {
            const parens = readParens(rest, 4);
            if (parens === null) return null;
            notSelectors.push(parens.inner);
            rest = rest.slice(parens.end);
            continue;
        }
        if (rest.startsWith(":nth-child(")) {
            const parens = readParens(rest, 10);
            if (parens === null) return null;
            const parsed = parseNth(parens.inner);
            if (parsed === null) return null;
            nth.push(parsed);
            rest = rest.slice(parens.end);
            continue;
        }
        if (rest.startsWith(":first-child")) {
            firstChild = true;
            rest = rest.slice(12);
            continue;
        }
        if (rest.startsWith(":last-child")) {
            lastChild = true;
            rest = rest.slice(11);
            continue;
        }
        return null;
    }
    return {
        tag,
        id,
        classes,
        attributes,
        notSelectors,
        nth,
        firstChild,
        lastChild
    };
}
function compoundSpecificity(compound) {
    const ids = compound.id === null ? 0 : 1;
    const classes = compound.classes.length + compound.attributes.length + compound.notSelectors.length + compound.nth.length + (compound.firstChild ? 1 : 0) + (compound.lastChild ? 1 : 0);
    const elements = compound.tag === null ? 0 : 1;
    return ids * 1_000_000 + classes * 1000 + elements;
}
function parentPosition(element) {
    const parent = element.parent;
    if (parent === null) return 1;
    return parent.children.indexOf(element) + 1;
}
function matchesNth(rule, position) {
    if (rule.a === 0) return position === rule.b;
    const diff = position - rule.b;
    return diff % rule.a === 0 && diff / rule.a >= 0;
}
function compoundMatches(element, compound) {
    if (compound.tag !== null && compound.tag !== element.tag) return false;
    if (compound.id !== null && compound.id !== element.id) return false;
    for (const cls of compound.classes){
        if (!element.classes.includes(cls)) return false;
    }
    for (const attribute of compound.attributes){
        const actual = element.attrs[attribute.name];
        if (actual === undefined) return false;
        if (attribute.value !== null && actual !== attribute.value) return false;
    }
    for (const inner of compound.notSelectors){
        const parsed = parseCompoundSelector(inner);
        if (parsed !== null && compoundMatches(element, parsed)) return false;
    }
    if (compound.firstChild && parentPosition(element) !== 1) return false;
    if (compound.lastChild) {
        const parent = element.parent;
        if (parent === null || parent.children[parent.children.length - 1] !== element) {
            return false;
        }
    }
    for (const rule of compound.nth){
        if (!matchesNth(rule, parentPosition(element))) return false;
    }
    return true;
}
function parseSelectorChain(selector) {
    const text = selector.trim();
    const parts = [];
    let i = 0;
    while(i < text.length){
        while(i < text.length && /\s/.test(text[i]))i += 1;
        if (i >= text.length) break;
        let combinator;
        const ch = text[i];
        if (ch === ">" || ch === "+" || ch === "~") {
            combinator = ch;
            i += 1;
            while(i < text.length && /\s/.test(text[i]))i += 1;
        } else {
            combinator = parts.length === 0 ? "" : " ";
        }
        const start = i;
        let depth = 0;
        while(i < text.length){
            const c = text[i];
            if (c === "(" || c === "[") depth += 1;
            else if (c === ")" || c === "]") depth -= 1;
            else if (depth === 0 && (/\s/.test(c) || c === ">" || c === "+" || c === "~")) {
                break;
            }
            i += 1;
        }
        const chunk = text.slice(start, i);
        if (chunk.length === 0) return null;
        const compound = parseCompoundSelector(chunk);
        if (compound === null) return null;
        parts.push({
            combinator,
            compound
        });
    }
    return parts.length === 0 ? null : parts;
}
function matchSelectorChain(element, parts, index) {
    if (!compoundMatches(element, parts[index].compound)) {
        return false;
    }
    if (index === 0) return true;
    const combinator = parts[index].combinator;
    const previousIndex = index - 1;
    if (combinator === ">") {
        return element.parent !== null && matchSelectorChain(element.parent, parts, previousIndex);
    }
    if (combinator === "+") {
        const previous = previousSibling(element);
        return previous !== null && matchSelectorChain(previous, parts, previousIndex);
    }
    if (combinator === "~") {
        let previous = previousSibling(element);
        while(previous !== null){
            if (matchSelectorChain(previous, parts, previousIndex)) return true;
            previous = previousSibling(previous);
        }
        return false;
    }
    if (combinator === " ") {
        let ancestor = element.parent;
        while(ancestor !== null){
            if (matchSelectorChain(ancestor, parts, previousIndex)) return true;
            ancestor = ancestor.parent;
        }
        return false;
    }
    return false;
}
function matchSelector(element, selector) {
    const parts = parseSelectorChain(selector);
    if (parts === null) return -1;
    if (!matchSelectorChain(element, parts, parts.length - 1)) return -1;
    let specificity = 0;
    for (const part of parts)specificity += compoundSpecificity(part.compound);
    return specificity;
}
function computeStyle(element, rules, cache) {
    const cached = cache.get(element);
    if (cached !== undefined) return cached;
    const best = new Map();
    const consider = (prop, candidate)=>{
        const current = best.get(prop);
        const better = current === undefined ? true : candidate.important !== current.important ? candidate.important : candidate.specificity > current.specificity || candidate.specificity === current.specificity && candidate.order >= current.order;
        if (better) best.set(prop, candidate);
    };
    for (const rule of rules){
        const specificity = matchSelector(element, rule.selector);
        if (specificity < 0) continue;
        for (const declaration of rule.declarations){
            consider(declaration.prop, {
                value: declaration.value,
                important: declaration.important,
                specificity,
                order: rule.order
            });
        }
    }
    element.inline.forEach((declaration, index)=>{
        consider(declaration.prop, {
            value: declaration.value,
            important: declaration.important,
            specificity: 1_000_000,
            order: 10_000_000 + index
        });
    });
    const computed = {};
    for (const [prop, candidate] of best)computed[prop] = candidate.value;
    cache.set(element, computed);
    return computed;
}
function toPx(value) {
    if (value === undefined) return undefined;
    const match = /^(-?\d+(?:\.\d+)?)(?:px)?$/.exec(value.trim());
    return match === null ? undefined : Number(match[1]);
}
function splitTopLevelSpaces(text) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for(let i = 0; i < text.length; i += 1){
        const ch = text[i];
        if (ch === "(" || ch === "[") depth += 1;
        else if (ch === ")" || ch === "]") depth -= 1;
        else if (depth === 0 && /\s/.test(ch)) {
            if (i > start) parts.push(text.slice(start, i));
            start = i + 1;
        }
    }
    if (start < text.length) parts.push(text.slice(start));
    return parts;
}
function resolveCssLength(value, style, depth = 0) {
    if (value === undefined || depth > 8) return undefined;
    const text = value.trim();
    if (text.length === 0) return undefined;
    const custom = /^var\(\s*(--[\w-]+)\s*\)$/.exec(text);
    if (custom !== null) {
        return resolveCssLength(style[custom[1]], style, depth + 1);
    }
    const calc = /^calc\(([\s\S]*)\)$/.exec(text);
    if (calc !== null) {
        let expression = calc[1];
        const variables = [
            ...expression.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)
        ];
        for (const variable of variables){
            const resolved = resolveCssLength(style[variable[1]], style, depth + 1);
            if (resolved === undefined) return undefined;
            expression = expression.replace(variable[0], String(resolved));
        }
        if (!/^[\d\s.+\-*/()]+$/.test(expression)) return undefined;
        try {
            const result = Number(evaluateExpression(expression, {}));
            return Number.isFinite(result) ? result : undefined;
        } catch  {
            return undefined;
        }
    }
    return toPx(text);
}
function edgeWidths(style) {
    let padL = 0;
    let padR = 0;
    let borL = 0;
    let borR = 0;
    const padding = toPx(style.padding);
    if (padding !== undefined) {
        padL = padding;
        padR = padding;
    }
    const paddingLeft = toPx(style["padding-left"]);
    if (paddingLeft !== undefined) padL = paddingLeft;
    const paddingRight = toPx(style["padding-right"]);
    if (paddingRight !== undefined) padR = paddingRight;
    const border = toPx(style.border);
    if (border !== undefined) {
        borL = border;
        borR = border;
    }
    const borderLeft = /^(\d+(?:\.\d+)?)px/.exec(style["border-left"] ?? "");
    if (borderLeft !== null) borL = Number(borderLeft[1]);
    const borderRight = /^(\d+(?:\.\d+)?)px/.exec(style["border-right"] ?? "");
    if (borderRight !== null) borR = Number(borderRight[1]);
    const borderLeftWidth = toPx(style["border-left-width"]);
    if (borderLeftWidth !== undefined) borL = borderLeftWidth;
    const borderRightWidth = toPx(style["border-right-width"]);
    if (borderRightWidth !== undefined) borR = borderRightWidth;
    return {
        padL,
        padR,
        borL,
        borR
    };
}
function contentWidth(element, ctx) {
    if (ctx.widths.has(element)) return ctx.widths.get(element);
    ctx.widths.set(element, undefined);
    const style = computeStyle(element, ctx.rules, ctx.styles);
    const edges = edgeWidths(style);
    const explicit = resolveCssLength(style.width, style);
    let width;
    if (explicit !== undefined) {
        width = style["box-sizing"] === "border-box" ? Math.max(0, explicit - edges.padL - edges.padR - edges.borL - edges.borR) : explicit;
    } else if (element.parent !== null) {
        const parent = element.parent;
        const parentStyle = computeStyle(parent, ctx.rules, ctx.styles);
        if (parentStyle.display === "flex") {
            width = flexItemWidth(element, ctx);
        } else if (parentStyle.display === "grid") {
            width = gridItemWidth(element, ctx);
        } else {
            const parentWidth = contentWidth(parent, ctx);
            if (parentWidth !== undefined) {
                width = Math.max(0, parentWidth - edges.padL - edges.padR - edges.borL - edges.borR);
            }
        }
    }
    ctx.widths.set(element, width);
    return width;
}
function flexBasisAndGrow(style) {
    let grow = 0;
    let basis;
    const flex = style.flex;
    if (flex !== undefined && flex !== "none") {
        const parts = flex.trim().split(/\s+/);
        if (parts.length === 1) {
            const first = parts[0];
            grow = Number(first) || 0;
            basis = 0;
        } else {
            grow = Number(parts[0]) || 0;
            const token = parts[2];
            if (token === undefined || token === "auto") {
                basis = resolveCssLength(style.width, style) ?? 0;
            } else {
                basis = resolveCssLength(token, style) ?? 0;
            }
        }
    } else {
        grow = Number(style["flex-grow"] ?? 0) || 0;
        const flexBasis = style["flex-basis"];
        if (flexBasis === undefined || flexBasis === "auto") {
            basis = resolveCssLength(style.width, style) ?? 0;
        } else {
            basis = resolveCssLength(flexBasis, style) ?? 0;
        }
    }
    return {
        basis: basis ?? 0,
        grow
    };
}
function gridItemWidth(element, ctx) {
    const parent = element.parent;
    if (parent === null) return undefined;
    const parentStyle = computeStyle(parent, ctx.rules, ctx.styles);
    const template = parentStyle["grid-template-columns"];
    if (template === undefined) return undefined;
    const tracks = splitTopLevelSpaces(template).map((token)=>resolveCssLength(token, parentStyle));
    if (tracks.some((track)=>track === undefined)) return undefined;
    const index = parent.children.indexOf(element);
    if (index < 0 || index >= tracks.length) return undefined;
    const style = computeStyle(element, ctx.rules, ctx.styles);
    const edges = edgeWidths(style);
    return Math.max(0, tracks[index] - edges.padL - edges.padR - edges.borL - edges.borR);
}
function flexItemWidth(element, ctx) {
    const parent = element.parent;
    if (parent === null) return undefined;
    const parentWidth = contentWidth(parent, ctx);
    if (parentWidth === undefined) return undefined;
    const bases = [];
    const grows = [];
    let totalBasis = 0;
    let growSum = 0;
    for (const child of parent.children){
        const style = computeStyle(child, ctx.rules, ctx.styles);
        const { basis, grow } = flexBasisAndGrow(style);
        bases.push(basis);
        grows.push(grow);
        totalBasis += basis;
        growSum += grow;
    }
    const index = parent.children.indexOf(element);
    if (index < 0) return undefined;
    const base = bases[index];
    const free = parentWidth - totalBasis;
    if (free > 0 && growSum > 0) {
        return base + free * grows[index] / growSum;
    }
    return base;
}
function measureBox(element, prop, ctx) {
    const style = computeStyle(element, ctx.rules, ctx.styles);
    const edges = edgeWidths(style);
    const content = contentWidth(element, ctx) ?? 0;
    if (prop === "clientWidth") {
        return Math.round(content + edges.padL + edges.padR);
    }
    return Math.round(content + edges.padL + edges.padR + edges.borL + edges.borR);
}
function measureSegment(segment, decoderName, strings, redVar, red) {
    const dec = escapeRegExp(decoderName);
    const env = {
        Math: {
            imul: Math.imul
        },
        [decoderName]: (index)=>strings[index]
    };
    if (redVar.length > 0) env[redVar] = red;
    for (const match of segment.matchAll(/\bvar\s+([^;]+);/g)){
        for (const declarator of splitTopLevel(match[1], ",")){
            const part = declarator.trim();
            const eq = topLevelAssignment(part);
            if (eq < 0) continue;
            const name = part.slice(0, eq).trim();
            if (!/^[A-Za-z_$][\w$]*$/.test(name)) continue;
            try {
                env[name] = evaluateExpression(part.slice(eq + 1), env);
            } catch  {}
        }
    }
    const elementsByVar = new Map();
    const styleTexts = [];
    const createRe = new RegExp(`([A-Za-z_$][\\w$]*)\\s*=\\s*[A-Za-z_$][\\w$]*\\s*\\[\\s*${dec}\\s*\\(\\s*(\\d+)\\s*\\)\\s*\\]\\s*\\(\\s*${dec}\\s*\\(\\s*(\\d+)\\s*\\)\\s*\\)`, "g");
    for (const match of segment.matchAll(createRe)){
        if (strings[Number(match[2])] !== "createElement") continue;
        const name = match[1];
        if (elementsByVar.has(name)) continue;
        elementsByVar.set(name, createElement(strings[Number(match[3])]));
    }
    for (const match of segment.matchAll(/([A-Za-z_$][\w$]*)\s*\.className\s*=\s*([^;]+);/g)){
        const element = elementsByVar.get(match[1]);
        if (element === undefined) continue;
        try {
            const value = evaluateExpression(match[2], env);
            element.className = String(value);
            element.classes = element.className.split(/\s+/).filter(Boolean);
        } catch  {}
    }
    for (const match of segment.matchAll(/([A-Za-z_$][\w$]*)\s*\.id\s*=\s*([^;]+);/g)){
        const element = elementsByVar.get(match[1]);
        if (element === undefined) continue;
        try {
            element.id = String(evaluateExpression(match[2], env));
        } catch  {}
    }
    for (const match of segment.matchAll(/([A-Za-z_$][\w$]*)\.setAttribute\(/g)){
        const element = elementsByVar.get(match[1]);
        if (element === undefined) continue;
        const open = (match.index ?? 0) + match[0].length - 1;
        let depth = 0;
        let close = -1;
        for(let i = open; i < segment.length; i += 1){
            const ch = segment[i];
            if (ch === "(") depth += 1;
            else if (ch === ")") {
                depth -= 1;
                if (depth === 0) {
                    close = i;
                    break;
                }
            }
        }
        if (close < 0) continue;
        const args = splitTopLevel(segment.slice(open + 1, close), ",");
        if (args.length !== 2) continue;
        try {
            const name = String(evaluateExpression(args[0], env));
            const value = String(evaluateExpression(args[1], env));
            element.attrs[name] = value;
        } catch  {}
    }
    for (const match of segment.matchAll(/([A-Za-z_$][\w$]*)\s*\.style\.cssText\s*=\s*([^;]+);/g)){
        const element = elementsByVar.get(match[1]);
        if (element === undefined) continue;
        try {
            const value = evaluateExpression(match[2], env);
            element.inline = parseDeclarations(String(value));
        } catch  {}
    }
    for (const match of segment.matchAll(/([A-Za-z_$][\w$]*)\s*\.textContent\s*=\s*([^;]+);/g)){
        const element = elementsByVar.get(match[1]);
        if (element === undefined) continue;
        try {
            const value = String(evaluateExpression(match[2], env));
            element.text = value;
            if (element.tag === "style") styleTexts.push(value);
        } catch  {}
    }
    for (const match of segment.matchAll(/([A-Za-z_$][\w$]*)\s*\.appendChild\(\s*([A-Za-z_$][\w$]*)\s*\)/g)){
        const parent = elementsByVar.get(match[1]);
        const child = elementsByVar.get(match[2]);
        if (parent === undefined || child === undefined) continue;
        if (child.parent !== null) continue;
        child.parent = parent;
        parent.children.push(child);
    }
    let target;
    const readRe = new RegExp(`([A-Za-z_$][\\w$]*)\\s*=\\s*([A-Za-z_$][\\w$]*)\\s*\\[\\s*${dec}\\s*\\(\\s*(\\d+)\\s*\\)\\s*\\]`, "g");
    for (const match of segment.matchAll(readRe)){
        const prop = strings[Number(match[3])];
        if (prop !== "offsetWidth" && prop !== "clientWidth") continue;
        const element = elementsByVar.get(match[2]);
        if (element === undefined) continue;
        target = element;
        break;
    }
    if (target === undefined) throw new Error("未找到布局测量的目标元素");
    const rules = [];
    for (const text of styleTexts)rules.push(...parseStyleSheet(text));
    const ctx = {
        rules,
        styles: new Map(),
        widths: new Map()
    };
    let prop = "offsetWidth";
    for (const match of segment.matchAll(readRe)){
        const candidate = strings[Number(match[3])];
        if (candidate === "offsetWidth" || candidate === "clientWidth") {
            prop = candidate;
            break;
        }
    }
    return measureBox(target, prop, ctx);
}
function extractWasm(js) {
    const call = /atob\(\s*([A-Za-z_$][\w$]*(?:\s*\+\s*[A-Za-z_$][\w$]*)+)\s*\)/.exec(js);
    if (call === null) {
        throw new Error("未找到 v6+ 的 atob(分片拼接) 调用，无法提取 Wasm");
    }
    const names = call[1].split("+").map((name)=>name.trim());
    let base64 = "";
    for (const name of names){
        const definition = new RegExp(`(?:var\\s+|,\\s*)${escapeRegExp(name)}\\s*=\\s*'([^']*)'`).exec(js);
        if (definition === null) throw new Error(`未找到 wasm 分片 ${name}`);
        base64 += definition[1];
    }
    const loop = /charCodeAt\([^)]*\)\^([\w$]+);\1=\(\1\+(\d+)\)&255/.exec(js);
    const startMatch = /new Uint8Array\([^)]*\.length\),[\w$]+=0,([\w$]+)=(\d+);/.exec(js);
    if (loop === null || startMatch === null) {
        throw new Error("未解析到 v6+ wasm 的流异或参数");
    }
    let mask = Number(startMatch[2]);
    const step = Number(loop[2]);
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for(let i = 0; i < binary.length; i += 1){
        bytes[i] = (binary.charCodeAt(i) ^ mask) & 0xff;
        mask = mask + step & 0xff;
    }
    return bytes;
}
const SEED_RE = /var\s+([A-Za-z_$][\w$]*)\s*=\s*\(function\(\)\s*\{\s*var\s+([A-Za-z_$][\w$]*)\s*=\s*(-?\d+)\s*;\s*for\s*\(\s*var\s+([A-Za-z_$][\w$]*)\s*=\s*0\s*;\s*\4\s*<\s*([A-Za-z_$][\w$]*)\s*\.length\s*;\s*\4\s*\+\+\s*\)\s*\{([\s\S]*?)\}\s*return\s+([A-Za-z_$][\w$]*)\s*\|\s*0\s*;\s*\}\)\(\)\s*;/;
function v6Seed(js, values) {
    const match = SEED_RE.exec(js);
    if (match === null) throw new Error("未解析到 v6+ 的种子哈希");
    const stateVar = match[2];
    const initial = Number(match[3]);
    const loopVar = match[4];
    const arrayName = match[5];
    const body = match[6];
    let state = initial | 0;
    for(let index = 0; index < values.length; index += 1){
        const env = {
            Math: {
                imul: Math.imul
            },
            [arrayName]: values,
            [loopVar]: index,
            [stateVar]: state
        };
        runStatements(body, env);
        state = Number(env[stateVar]) | 0;
    }
    return state | 0;
}
function v6Imports(js, values) {
    const arrayName = findKArray(js);
    const three = [];
    const two = [];
    for (const match of js.matchAll(/function\s*\(([^()]*)\)\s*\{([^{}]*)\}/g)){
        const params = match[1].split(",").map((param)=>param.trim()).filter((param)=>param.length > 0);
        const body = match[2];
        if (params.length !== 2 && params.length !== 3) continue;
        if (!body.includes(`${arrayName}[`) || !body.includes(".length")) continue;
        const entry = {
            params,
            body
        };
        if (params.length === 3) three.push(entry);
        else two.push(entry);
    }
    const threeFn = three[0];
    const twoFn = two[0];
    if (threeFn === undefined || twoFn === undefined) {
        throw new Error("未找到 v6+ 的两个导入函数");
    }
    const compile = (info)=>{
        return (...args)=>{
            const env = {
                Math: {
                    imul: Math.imul
                },
                [arrayName]: values
            };
            info.params.forEach((param, index)=>{
                env[param] = args[index];
            });
            try {
                runStatements(info.body, env);
            } catch (error) {
                if (error instanceof ReturnSignal) {
                    return Number(error.value) | 0;
                }
                throw error;
            }
            return 0;
        };
    };
    const threeFnCompiled = compile(threeFn);
    const twoFnCompiled = compile(twoFn);
    return {
        hulj: threeFnCompiled,
        xugo: twoFnCompiled
    };
}
function parseKeyLengths(js) {
    const loopRe = /for\s*\(\s*([A-Za-z_$][\w$]*)\s*=\s*0\s*;\s*\1\s*<\s*(\d+)\s*;\s*\1\s*\+\+\s*\)\s*[A-Za-z_$][\w$]*\s*\+=\s*String\.fromCharCode\(\s*[A-Za-z_$][\w$]*\s*\[\s*[A-Za-z_$][\w$]*\s*\+([^\]]+)\]\)/g;
    let ckeyLength = -1;
    let vkeyLength = -1;
    let vkeyOffset = -1;
    for (const match of js.matchAll(loopRe)){
        const length = Number(match[2]);
        const rest = match[3].trim();
        const offsetMatch = /^(\d+)\+/.exec(rest);
        if (offsetMatch !== null) {
            vkeyOffset = Number(offsetMatch[1]);
            vkeyLength = length;
        } else if (ckeyLength < 0) {
            ckeyLength = length;
        }
    }
    if (ckeyLength < 0 || vkeyLength < 0 || vkeyOffset < 0) {
        throw new Error("未解析到 ckey/vkey 的读取长度");
    }
    return {
        ckeyLength,
        vkeyLength,
        vkeyOffset
    };
}
function expandDecoderCalls(text, decoderName, strings) {
    const re = new RegExp(`${escapeRegExp(decoderName)}\\s*\\(\\s*(\\d+)\\s*\\)`, "g");
    return text.replace(re, (_whole, index)=>strings[Number(index)] ?? "");
}
function parseModern(js) {
    const decoder = findDecoder(js);
    const decoderName = decoder.name;
    const strings = decoder.strings;
    const arrayName = findKArray(js);
    const seedMatch = SEED_RE.exec(js);
    if (seedMatch === null) throw new Error("未找到 v6+ 的种子哈希");
    const seedStart = seedMatch.index;
    const assignRe = new RegExp(`\\b${escapeRegExp(arrayName)}\\s*\\[\\s*(\\d+)\\s*\\]\\s*=\\s*\\(function\\(\\)\\s*\\{`, "g");
    const starts = [
        ...js.matchAll(assignRe)
    ].map((match)=>({
            index: match.index,
            slot: Number(match[1])
        }));
    if (starts.length === 0) throw new Error("未找到指纹数组赋值");
    const segments = [];
    for(let i = 0; i < starts.length; i += 1){
        const start = starts[i];
        const next = starts[i + 1];
        const end = next === undefined ? seedStart : next.index;
        const text = js.slice(start.index, end);
        const decoded = expandDecoderCalls(text, decoderName, strings);
        let kind;
        if (decoded.includes("getContext")) kind = "canvas";
        else if (text.includes(".style.cssText") || text.includes(".textContent")) kind = "layout";
        else if (text.includes("isPrototypeOf") || text.includes(".protocol")) kind = "formula";
        else throw new Error(`无法识别的指纹检测段（下标 ${start.slot}）`);
        segments.push({
            slot: start.slot,
            text,
            kind
        });
    }
    const values = new Array(5).fill(0);
    const canvasSegment = segments.find((segment)=>segment.kind === "canvas");
    if (canvasSegment === undefined) throw new Error("缺少画布指纹检测");
    const canvas = canvasValue(canvasSegment.text, decoderName, strings);
    values[canvasSegment.slot] = canvas.value;
    for (const segment of segments){
        if (segment.kind === "canvas") continue;
        values[segment.slot] = segment.kind === "formula" ? formulaValue(segment.text, decoderName, strings) : measureSegment(segment.text, decoderName, strings, canvas.redVar, canvas.red);
    }
    const wasmBytes = extractWasm(js);
    const runExportMatch = new RegExp(`exports\\s*\\[\\s*${escapeRegExp(decoderName)}\\s*\\(\\s*(\\d+)\\s*\\)\\s*\\]\\s*\\(`).exec(js);
    if (runExportMatch === null) throw new Error("未找到 v6+ wasm 的导出函数名");
    const runExport = strings[Number(runExportMatch[1])];
    if (runExport === undefined) throw new Error("导出函数名索引越界");
    const keyLengths = parseKeyLengths(js);
    return {
        strings,
        values,
        wasmBytes,
        runExport,
        ...keyLengths
    };
}
function parseV6Script(js) {
    return parseModern(js);
}

return { isV6Script, parseV6Script, v6Imports, v6Seed };
})();
__mods["./ckey.ts"] = (function() {
const { envHash, extractFingerprint, extractFingerprintValues, fnv1a32, isFingerprintArrayScript } = __mods["./fingerprint.ts"];
const { run } = __mods["./interpreter.ts"];
const { WasmModule } = __mods["./module.ts"];
const { isV6Script, parseV6Script, v6Imports, v6Seed } = __mods["./v6.ts"];
const AT0B_REGEX = /atob\s*\(\s*['"]([^'"]+)['"]/s;
const CKEY_HEX_LENGTH = 40;
const CKEY_HEX = /^[0-9a-f]+$/;
function deriveCkeyVkey(js) {
    if (isV6Script(js)) return deriveV6(js);
    const wasmBytes = extractWasmBytes(js);
    return isFingerprintArrayScript(js) ? deriveV5(wasmBytes, js) : deriveV4(wasmBytes, js);
}
function deriveV6(js) {
    const parsed = parseV6Script(js);
    const seed = v6Seed(js, parsed.values);
    const imports = v6Imports(js, parsed.values);
    const module = new WasmModule(parsed.wasmBytes);
    const runIndex = module.exportFunc(parsed.runExport);
    if (runIndex === null) {
        throw new Error(`v6 wasm 缺少导出函数 ${parsed.runExport}`);
    }
    const results = run(module, seed, ()=>{}, undefined, imports, runIndex);
    const pointer = results[0] ?? -1;
    const { ckeyLength, vkeyLength, vkeyOffset } = parsed;
    if (pointer < 0 || pointer + vkeyOffset + vkeyLength > module.memory.length) {
        throw new Error(`v6 wasm 返回的结果地址无效：${pointer}`);
    }
    const ckey = readLatin1(module.memory, pointer, ckeyLength);
    const vkey = readLatin1(module.memory, pointer + vkeyOffset, vkeyLength);
    if (!looksLikeKeys({
        ckey,
        vkey
    })) {
        throw new Error("完整性检查脚本（v6）派生出的 ckey/vkey 格式异常");
    }
    return {
        ckey,
        vkey,
        fingerprint: null,
        variant: "v6+",
        values: parsed.values
    };
}
function deriveV4(wasmBytes, js) {
    const fingerprint = tryExtractFingerprint(js);
    if (fingerprint === null) {
        throw new Error("未能从完整性检查脚本中提取浏览器指纹，无法派生 ckey/vkey");
    }
    let first = null;
    for(let count = fingerprint.extraMagics.length; count >= 0; count--){
        const keys = deriveWithSeed(wasmBytes, envHash({
            ...fingerprint,
            extraMagics: fingerprint.extraMagics.slice(0, count)
        }));
        if (first === null) first = keys;
        if (looksLikeKeys(keys)) return {
            ...keys,
            fingerprint,
            variant: "v4"
        };
    }
    if (first === null) {
        throw new Error("没有可用的指纹组合，无法派生 ckey/vkey");
    }
    return {
        ...first,
        fingerprint,
        variant: "v4"
    };
}
function deriveV5(wasmBytes, js) {
    const values = extractFingerprintValues(js);
    const fingerprint = {
        gridWidth: values[0],
        canvasOk: true,
        domOk: true,
        cssWidth: values[3],
        extraMagics: values.slice(4)
    };
    const keys = deriveWithSeed(wasmBytes, fnv1a32(values), (index, state)=>stepValue(values, index, state));
    if (!looksLikeKeys(keys)) {
        throw new Error("完整性检查脚本（v5）派生出的 ckey/vkey 格式异常");
    }
    return {
        ...keys,
        fingerprint,
        variant: "v5"
    };
}
function stepValue(values, index, state) {
    const m = values[index % values.length];
    const mixed = Math.imul(state, 16777619) ^ m ^ Math.imul(index, 1013904223);
    return mixed << 7 | mixed >>> 25 | 0;
}
function looksLikeKeys(keys) {
    return keys.ckey.length === CKEY_HEX_LENGTH && CKEY_HEX.test(keys.ckey) && keys.vkey.startsWith("{");
}
function deriveWithSeed(wasmBytes, seed, step) {
    const module = new WasmModule(wasmBytes);
    let ckey = "";
    let vkey = "";
    run(module, seed, (ckeyPtr, ckeyLen, valuePtr, valueLen)=>{
        ckey = readLatin1(module.memory, ckeyPtr, ckeyLen);
        vkey = readLatin1(module.memory, valuePtr, valueLen);
    }, step);
    return {
        ckey,
        vkey
    };
}
function extractBase64(js) {
    const match = AT0B_REGEX.exec(js);
    if (match === null) {
        throw new Error("未找到 atob('...') 调用，无法提取内嵌的 Wasm 二进制");
    }
    return match[1];
}
function extractWasmBytes(js) {
    const base64 = extractBase64(js);
    let binary;
    try {
        binary = atob(base64);
    } catch  {
        throw new Error("内嵌 base64 解码失败，无法得到 Wasm 字节");
    }
    const bytes = new Uint8Array(binary.length);
    for(let i = 0; i < binary.length; i++){
        bytes[i] = binary.charCodeAt(i) & 0xff;
    }
    return bytes;
}
function tryExtractFingerprint(js) {
    try {
        return extractFingerprint(js);
    } catch  {
        return null;
    }
}
function readLatin1(memory, start, length) {
    if (start < 0 || length < 0 || start + length > memory.length) {
        throw new Error(`宿主回调的内存范围越界：起始 ${start}，长度 ${length}`);
    }
    let text = "";
    for(let i = 0; i < length; i++){
        text += String.fromCharCode(memory[start + i] & 0xff);
    }
    return text;
}

return { deriveCkeyVkey, stepValue };
})();
globalThis.__CkeyRuntime = { deriveCkeyVkey: __mods["./ckey.ts"].deriveCkeyVkey };
return globalThis.__CkeyRuntime;
})();
// ---- embedded RC4 stream decryptor ----
void (function () {
const DEFAULT_DECRYPT_KEY = '52b7ac39';

const K9 = [0xfaf3, 0xc56d, 0x16a2, 0x9dd5, 0xbbd9, 0x2e02, 0xbefb, 0x6f03, 0x7ee1];
const K16 = [0x9e37, 0x79b9, 0x1234, 0x5678, 0x9abc, 0xdef0, 0x2468, 0x1357, 0xa5a5, 0x5a5a, 0xf00f, 0x0ff0, 0xface, 0xcafe, 0xbeef, 0xdead];
const PERM = [7, 2, 15, 4, 11, 0, 13, 6, 9, 14, 1, 8, 3, 10, 5, 12, 23, 18, 31, 20, 27, 16, 29, 22, 25, 30, 17, 24, 19, 26, 21, 28];
const SEED = [0x11, 0x6c, 0xf5, 0x47, 0xc4, 0x96, 0x15, 0x5b, 0x70, 0x61, 0xdc, 0x7e, 0xeb, 0x69, 0x0b, 0x3b, 0x9b, 0x3d, 0xc7, 0x68, 0x63, 0x70, 0xec, 0x97, 0xc0, 0xb8, 0x40, 0x55, 0x58, 0xba, 0xd9, 0x9e, 0xc0, 0x9d, 0x77, 0x96, 0x76, 0x1b, 0x89, 0x7a, 0xd8, 0xb4, 0x8b, 0xa5, 0x72, 0x1a, 0x6e, 0x11, 0x72, 0x65, 0xa5, 0x48, 0xae, 0x86, 0x3d, 0x0a, 0x2f, 0xec, 0x5b, 0x7c, 0xce, 0x09, 0xba, 0x83];
function keyHash(key) {
  if (key.length < 17) return 999;
  let sum = 0;
  for (let i = 0; i < 17; i++) { const d = key[i] - 'player.novipnoad.'.charCodeAt(i); sum += d < 0 ? -d : d; }
  let h = -2128831035 | 0;
  for (let i = 17; i < key.length; i++) h = Math.imul(h ^ key[i], 16777619) | 0;
  const hu = (h >>> 0) % 65521;
  let p = 1;
  for (let j = 0; j < 9; j++) { const t = (hu - K9[j] + 65521) % 65521; p = (p * t) % 65521; }
  return (sum + p) & 0xffff;
}
function rotl16(x, n) { return ((x << n) | (x >>> (16 - n))) & 0xffff; }
function deriveRc4Key(hash) {
  const s = new Array(32);
  for (let i = 0; i < 32; i++) s[i] = (SEED[2 * i] & 0xff) | ((SEED[2 * i + 1] & 0xff) << 8);
  const t = new Array(32).fill(0);
  for (let round = 0; round < 16; round++) {
    const k = K16[round];
    for (let j = 0; j < 16; j++) {
      const a = s[j], b = s[j + 16];
      const y = (a + rotl16((b ^ k) & 0xffff, 7)) & 0xffff;
      const z = (b ^ rotl16(y, 11) ^ hash) & 0xffff;
      t[j] = y; t[j + 16] = z;
    }
    for (let j = 0; j < 32; j++) s[PERM[j]] = t[j];
  }
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i++) out[i] = ((s[i] ^ (s[(i + 7) % 32] >>> 8)) & 0xff);
  return out;
}
function rc4Bytes(cipherB64, keyBytes) {
  const buf = Buffer.from(cipherB64, 'base64');
  const S = new Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + keyBytes[i % keyBytes.length]) % 256;
    const tmp = S[i]; S[i] = S[j]; S[j] = tmp;
  }
  const out = Buffer.alloc(buf.length);
  let ii = 0; j = 0;
  for (let k = 0; k < buf.length; k++) {
    ii = (ii + 1) % 256; j = (j + S[ii]) % 256;
    const tmp = S[ii]; S[ii] = S[j]; S[j] = tmp;
    out[k] = buf[k] ^ S[(S[ii] + S[j]) % 256];
  }
  return out;
}
function decryptCandidates(cipher, host, extraKeys) {
  const candidates = [];
  if (host) {
    const kb = deriveRc4Key(keyHash(Uint8Array.from(Buffer.from(host, 'latin1'))));
    candidates.push(kb);
  }
  for (const k of (extraKeys || [DEFAULT_DECRYPT_KEY])) {
    if (k) candidates.push(Buffer.from(String(k), 'latin1'));
  }
  for (const kb of candidates) {
    try {
      const txt = rc4Bytes(cipher, kb).toString('utf8');
      if (txt && txt[0] === '{') {
        const obj = JSON.parse(txt);
        if (obj && obj.quality) return { obj, key: kb.toString('hex') };
      }
    } catch (_) {}
  }
  return null;
}

globalThis.__Rc4Runtime = { decryptCandidates };
return globalThis.__Rc4Runtime;
})();
