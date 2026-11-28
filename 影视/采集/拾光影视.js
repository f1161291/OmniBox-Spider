/**
 * @name 拾光影视
 * @version 1.0.1
 * @description OmniBox Spider for tv.time1080.xyz（拾光影视）；站内数据走 JSON API（proxy.php / quark_hot.php），播放经 jx.lxyy.club public.php 解析：内置实测可用的 json 线路直链（SD-4K/ZX-1080/LX2-1080），失败动态拉 interfaces 兜底，最后回落网页解析页。v1.0.1 修复首页热榜封面不显示：热榜 pic 是豆瓣图床直链（img3.doubanio.com 防盗链，无 Referer 418 / 带 Referer 403），改用站点同源代理 poster_proxy（api/quark_poster.php?index=N，无防盗链），详情页用采集站图床不受影响
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/拾光影视.js

const OmniBox = (function(){try{return require('omnibox_sdk');}catch(_){return {log(l,m){try{process.stderr.write(`[${l}] ${m}\n`);}catch(_){}}};}})();
const runner = (function(){try{return require('spider_runner');}catch(_){return {run(){}};}})();

const SITE  = "https://tv.time1080.xyz";
const PROXY = SITE + "/api/proxy.php";
const HOT   = SITE + "/api/quark_hot.php";
const LX    = "https://jx.lxyy.club";
const UA    = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

// 全局日志规则：主链路必须调用 OmniBox.log（终端调试面板只采集它）；同时写 stderr 供本地诊断。绝不写 stdout。
function log(level, msg){
  const line = "[拾光][" + level + "] " + msg;
  try { process.stderr.write(line + "\n"); } catch (_) {}
  try { Promise.resolve(OmniBox.log(level, line)).catch(function(){}); } catch (_) {}
}

// 实测稳定可用的 public.php json 解析线路（type=json，直接给 hls 直链）
const BUILTIN_JSON_INTERFACES = ["f35b4726661b7cfa", "5574ef209f3fff55", "f14dd7ed1f8c84de"]; // SD-4K / ZX-1080 / LX2-1080

const HOT_CATS = [
  {type_id:"movie",   type_name:"电影"},
  {type_id:"tv",      type_name:"电视剧"},
  {type_id:"anime",   type_name:"动漫"},
  {type_id:"variety", type_name:"综艺"},
  {type_id:"short",   type_name:"短剧"}
];

function randHex(bytes){
  let s = "";
  try {
    const b = new Uint8Array(bytes);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i=0;i<b.length;i++) b[i] = Math.floor(Math.random()*256);
    for (let i=0;i<b.length;i++) s += b[i].toString(16).padStart(2,"0");
  } catch (_) {
    while (s.length < bytes*2) s += Math.floor(Math.random()*16).toString(16);
  }
  return s;
}

function b64(s){ return Buffer.from(String(s),"utf8").toString("base64"); }
function unb64(s){ try { return Buffer.from(String(s),"base64").toString("utf8"); } catch (_) { return ""; } }

async function requestJson(url, opts){
  opts = opts || {};
  const headers = Object.assign({
    "User-Agent": UA,
    "Referer": SITE + "/",
    "Accept": "application/json, text/plain, */*"
  }, opts.headers || {});
  const o = { method: opts.method || "GET", headers: headers };
  if (opts.body) o.body = opts.body;
  const res = await OmniBox.request(url, o);
  let body = res && res.body;
  if (typeof body !== "string") body = "";
  try { return JSON.parse(body); } catch (_) { return null; }
}

function hotToCards(data, cat){
  const items = (data && Array.isArray(data.items)) ? data.items : [];
  const list = [];
  const seen = new Set();
  for (const it of items){
    const name = String(it.name || "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    // 热榜 pic 多为豆瓣图床直链（img3.doubanio.com 有防盗链：无 Referer 418 / 带 Referer 403），
    // 宿主端加载封面必失败。站点自带同源代理 poster_proxy（api/quark_poster.php?...&index=N）
    // 按 index 一一对应且无防盗链，优先用它；仅无代理时退回 pic。
    let pic = "";
    if (it.poster_proxy) pic = SITE + "/" + String(it.poster_proxy).replace(/^\//,"");
    else pic = it.pic || "";
    list.push({
      vod_id: "hot|" + b64(name),
      vod_name: name,
      vod_pic: pic,
      vod_remarks: (it.year ? String(it.year) + " · " : "") + "夸克热搜榜",
      vod_content: String(it.content || "").replace(/<[^>]*>/g,"").trim(),
      vod_year: it.year || ""
    });
  }
  return list;
}

function resultToCard(v){
  const src = String(v.source || "qilin");
  const id  = String(v.id || "");
  return {
    vod_id: src + "|" + id,
    vod_name: String(v.name || "未知").trim(),
    vod_pic: v.pic || "",
    vod_remarks: String(v.remarks || v.year || "").trim(),
    vod_year: v.year || "",
    vod_area: v.area || "",
    vod_actor: v.actor || "",
    vod_director: v.director || "",
    vod_content: String(v.content || "").replace(/<[^>]*>/g,"").trim(),
    vod_tag: v.source_name || src
  };
}

function isMediaUrl(u){ return /\.(m3u8|mp4|flv|ts|mkv)(\?|$)/i.test(String(u||"")) || /\/m3u8(\?|$)/i.test(String(u||"")); }

// jx.lxyy.club public.php：拿直链
async function lxPost(body){
  return await requestJson(LX + "/public.php", {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Referer": SITE + "/",
      "Origin": LX,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

async function resolveLx(url, code){
  const browser = randHex(16);
  const base = { url: url, code: code || "", browser: browser, excluded: [], caller: SITE + "/" };
  const usable = function(r){
    return r && r.success && r.url && /^https:/i.test(r.url) && /^(hls|mp4|dash)$/i.test(String(r.format||""));
  };
  // 1) 内置实测可用线路（通常一次命中）
  for (const id of BUILTIN_JSON_INTERFACES){
    try {
      const r = await lxPost(Object.assign({}, base, {interface: id}));
      if (usable(r)) { log("info", "LX解析命中内置线路 " + id + " format=" + r.format); return {url:r.url, format:r.format, name:id}; }
    } catch (e) { log("error", "LX解析内置线路 " + id + " err " + e); }
  }
  // 2) 内置全失败：动态拉 interfaces，逐条试 json 类型
  try {
    const first = await lxPost(base);
    if (first && first.success){
      const rows = Array.isArray(first.interfaces) ? first.interfaces : [];
      for (const it of rows){
        if (!it || it.type !== "json" || !it.id || BUILTIN_JSON_INTERFACES.indexOf(it.id) >= 0) continue;
        try {
          const r = await lxPost(Object.assign({}, base, {interface: it.id}));
          if (usable(r)) { log("info", "LX解析命中动态线路 " + it.name + " format=" + r.format); return {url:r.url, format:r.format, name:it.name}; }
        } catch (_) {}
      }
      // 3) 全失败：网页解析页交宿主 parse:1
      if (first.url && /^https:/i.test(first.url)) { log("info", "LX解析仅得网页解析页，回落 parse:1"); return {url:first.url, format:"web", name:"网页解析"}; }
    }
  } catch (e) { log("error", "LX解析动态兜底 err " + e); }
  return null;
}

async function home(params, context){
  log("info", "home params=" + JSON.stringify(params || {}));
  const list = [];
  try {
    const data = await requestJson(HOT + "?category=movie&page=1");
    if (data && data.success) list.push.apply(list, hotToCards(data, "movie"));
  } catch (e) { log("error", "home hot err " + e); }
  log("info", "home cards=" + list.length);
  return { class: HOT_CATS, list: list };
}

async function category(params, context){
  const tid = String(params.categoryId || params.tid || params.type_id || "movie");
  const pg  = Number(params.page) || 1;
  const valid = HOT_CATS.some(function(c){ return c.type_id === tid; });
  const cat = valid ? tid : "movie";
  log("info", "category cat=" + cat + " page=" + pg);
  const list = [];
  let pagecount = 1, total = 0;
  try {
    const data = await requestJson(HOT + "?category=" + encodeURIComponent(cat) + "&page=" + pg);
    if (data && data.success){
      list.push.apply(list, hotToCards(data, cat));
      total = Number(data.count || list.length);
      pagecount = data.has_more ? (pg + 5) : pg;
    }
  } catch (e) { log("error", "category err " + e); }
  log("info", "category cards=" + list.length + " total=" + total);
  return { page: pg, pagecount: pagecount, total: total, list: list };
}

async function search(params, context){
  const wd = String(params.keyword || params.wd || params.searchKey || "").trim();
  const pg = Number(params.page) || 1;
  log("info", "search wd=" + wd + " page=" + pg);
  if (!wd) return { list: [], page: pg, pagecount: 1, total: 0 };
  const list = [];
  let total = 0;
  try {
    let url = PROXY + "?action=search&wd=" + encodeURIComponent(wd) + "&page=" + pg;
    let data = await requestJson(url);
    // 验证码兜底（站点搜索过快时下发 question/token）
    if (data && data.need_captcha && data.token){
      log("info", "search need_captcha token=" + String(data.token).slice(0,12));
      url += "&captcha=" + encodeURIComponent(data.token) + "&captcha_answer=" + encodeURIComponent(params.captcha_answer || "");
      data = await requestJson(url);
    }
    if (data && data.success && Array.isArray(data.results)){
      const seen = new Set();
      for (const v of data.results){
        const key = String(v.source || "") + "|" + String(v.id || "");
        if (seen.has(key)) continue;
        seen.add(key);
        list.push(resultToCard(v));
      }
      total = Number(data.total || list.length);
    }
  } catch (e) { log("error", "search err " + e); }
  log("info", "search cards=" + list.length + " total=" + total);
  return { list: list, page: pg, pagecount: Math.max(1, Math.ceil(total/20)), total: total };
}

async function detail(params, context){
  let vid = String(params.videoId || params.id || "");
  log("info", "detail vodId=" + vid);
  // 热榜卡片：hot|base64(name) → 先搜索取第一条真实资源
  if (vid.indexOf("hot|") === 0){
    const name = unb64(vid.slice(4));
    log("info", "detail hot search name=" + name);
    try {
      const s = await requestJson(PROXY + "?action=search&wd=" + encodeURIComponent(name) + "&page=1");
      if (s && s.success && Array.isArray(s.results) && s.results.length){
        const v = s.results[0];
        vid = String(v.source || "qilin") + "|" + String(v.id);
      }
    } catch (e) { log("error", "detail hot search err " + e); }
  }
  const parts = vid.split("|");
  const source = parts[0] || "qilin";
  const id = parts.slice(1).join("|");
  if (!id) { log("error", "detail no id"); return { list: [] }; }

  try {
    const data = await requestJson(PROXY + "?action=detail&source=" + encodeURIComponent(source) + "&id=" + encodeURIComponent(id));
    const d = (data && Array.isArray(data.details) && data.details.length) ? data.details[0] : null;
    if (!d) { log("error", "detail empty source=" + source + " id=" + id); return { list: [] }; }
    const groups = Array.isArray(d.episodes) ? d.episodes : [];
    const sources = [];
    const froms = [];
    const urls = [];
    for (const g of groups){
      const group = String(g.group || "默认");
      const eps = Array.isArray(g.episodes) ? g.episodes : [];
      const items = [];
      for (let i=0; i<eps.length; i++){
        const ep = eps[i];
        const playId = b64(JSON.stringify({s:source, i:id, g:group, u:ep.url || "", t:ep.name || ""}));
        items.push({ name: ep.name || ("第" + (i+1) + "集"), playId: playId });
      }
      if (!items.length) continue;
      const lineName = groups.length === 1 ? (d.source_name || source) : group;
      sources.push({ name: lineName, episodes: items });
      froms.push(lineName);
      urls.push(items.map(function(x){ return x.playId; }).join("#"));
    }
    if (!sources.length){
      sources.push({ name: d.source_name || source, episodes: [{ name:"播放", playId: b64(JSON.stringify({s:source,i:id,g:"",u:d.play_url||"",t:"播放"})) }] });
      froms.push(d.source_name || source);
      urls.push(sources[0].episodes[0].playId);
    }
    log("info", "detail " + d.name + " lines=" + sources.length);
    return {
      list: [{
        vod_id: vid,
        vod_name: d.name || "未知",
        vod_pic: d.pic || "",
        vod_year: d.year || "",
        vod_area: d.area || "",
        vod_actor: d.actor || "",
        vod_director: d.director || "",
        vod_content: String(d.content || "").replace(/<[^>]*>/g,"").trim(),
        vod_play_from: froms.join("$$$"),
        vod_play_url: urls.join("$$$"),
        vod_play_sources: sources
      }]
    };
  } catch (e) { log("error", "detail err " + e); return { list: [] }; }
}

async function play(params, context){
  const raw = String(params.playId || params.id || "");
  log("info", "play playId=" + raw.slice(0, 120));
  let meta = {};
  try { meta = JSON.parse(unb64(raw)); } catch (_) {}
  const url = String(meta.u || "");
  const code = String(meta.g || "");
  const flag = code || meta.s || "拾光";

  // 1) 已是媒体直链（mj 巨量源等）：直接 parse:0
  if (isMediaUrl(url)){
    log("info", "play 直链 parse:0 " + url.slice(0, 100));
    return { urls: [{ name: meta.t || "播放", url: url }], flag: flag, parse: 0, header: { "User-Agent": UA, "Referer": SITE + "/" } };
  }

  // 2) 平台播放页（qilin 官采源等）：走 jx.lxyy.club public.php 解析
  if (url){
    const r = await resolveLx(url, code);
    if (r && r.format !== "web"){
      log("info", "play 解析直链 format=" + r.format + " " + r.url.slice(0, 100));
      return { urls: [{ name: r.name || flag, url: r.url }], flag: flag, parse: 0, header: { "User-Agent": UA, "Referer": SITE + "/" } };
    }
    if (r && r.format === "web"){
      log("info", "play 网页解析页 parse:1");
      return { urls: [{ name: "网页解析", url: r.url }], flag: flag, parse: 1, header: { "User-Agent": UA, "Referer": SITE + "/" } };
    }
  }

  // 3) 兜底：站点 iframe 解析页
  const fallback = LX + "/index.php?url=" + encodeURIComponent(url);
  log("info", "play 兜底 parse:1 " + fallback.slice(0, 100));
  return { urls: [{ name: "播放", url: fallback }], flag: flag, parse: 1, header: { "User-Agent": UA, "Referer": SITE + "/" } };
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
