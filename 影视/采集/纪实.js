/**
 * @name 纪实
 * @version 1.1.0
 * @description OmniBox Spider for jishi.cctv.com（央视纪实台，纪录片）；home/category 解析静态列表卡片，search 走 search.cctv.com/ifsearch.php JSON 接口，detail 走 api.cntv.cn getVideoListByAlbumIdNew 拿全部分集，play 走 vdn.apps.cntv.cn getHttpVideoInfo.do 解析 hls_h5e_url/hls_enc_url 的完整码率阶梯（450/850/1200/2000，最高实测 1920x1080），按码率从高到低返回多线路 parse:0
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/纪实.js

const OmniBox = (function(){try{return require('omnibox_sdk');}catch(_){return {log(l,m){try{process.stderr.write(`[${l}] ${m}\n`);}catch(_){}}};}})();
const runner = (function(){try{return require('spider_runner');}catch(_){return {run(){}};}})();

const SITE = "http://jishi.cctv.com";
const SEARCH = "https://search.cctv.com";
const ALBUM_API = "https://api.cntv.cn/NewVideo/getVideoListByAlbumIdNew";
const PLAY_API = "https://vdn.apps.cntv.cn/api/getHttpVideoInfo.do";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

// 全局日志规则：主链路必须调用 OmniBox.log（宿主调试面板只采集它）；同时写 stderr 供本地诊断。绝不写 stdout。
function log(level, msg){
  const line = "[jishi][" + level + "] " + msg;
  try { process.stderr.write(line + "\n"); } catch (_) {}
  try { Promise.resolve(OmniBox.log(level, line)).catch(function(){}); } catch (_) {}
}

// 分类：slug 对应 http://jishi.cctv.com/doc/list/{slug}/index.shtml
const CATS = [
  {type_id:"fl/jj",      type_name:"经济"},
  {type_id:"fl/dw",      type_name:"动物"},
  {type_id:"fl/food",    type_name:"美食"},
  {type_id:"fl/whys",    type_name:"文化艺术"},
  {type_id:"fl/kgfx",    type_name:"考古发现"},
  {type_id:"fl/xzaj",    type_name:"刑侦案件"},
  {type_id:"fl/zn",      type_name:"灾难"},
  {type_id:"fl/hkht",    type_name:"航空航天"},
  {type_id:"fl/yzam",    type_name:"宇宙奥秘"},
  {type_id:"fl/ty",      type_name:"体育"},
  {type_id:"fl/zw",      type_name:"植物"},
  {type_id:"fl/ly",      type_name:"旅游"},
  {type_id:"fl/dz",      type_name:"谍战"},
  {type_id:"fl/nx",      type_name:"女性"},
  {type_id:"fl/qs",      type_name:"青少"},
  {type_id:"fl/jzgc",    type_name:"建筑工程"},
  {type_id:"lx/military",type_name:"军事"},
  {type_id:"lx/explore", type_name:"探索"},
  {type_id:"lx/social",  type_name:"社会"},
  {type_id:"lx/Nature",  type_name:"自然"},
  {type_id:"lx/other",   type_name:"其他"}
];

function stripTags(s){
  return String(s||"").replace(/<[^>]*>/g,"").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim();
}
function fixPic(p){
  const s = String(p||"").trim();
  if (!s) return "";
  if (s.startsWith("//")) return "https:" + s;
  if (s.startsWith("http")) return s;
  return "";
}

async function fetchText(url, referer){
  const headers = { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" };
  if (referer) headers["Referer"] = referer;
  const res = await OmniBox.request(url, { headers: headers });
  const status = res && (res.statusCode || res.status);
  const body = (res && typeof res.body === "string") ? res.body : "";
  if (status && status !== 200){
    log("warn", "HTTP " + status + " @ " + url.slice(0, 120));
  }
  return body;
}

async function fetchJson(url, referer){
  const text = await fetchText(url, referer);
  if (!text) return null;
  try { return JSON.parse(text); } catch (e) {
    log("error", "JSON 解析失败 @ " + url.slice(0, 120) + " : " + String(e).slice(0, 120));
    return null;
  }
}

// 从任意 cctv 详情链接里提视频 ID（VIDA=专辑，VIDE=单集）
function pickVideoId(url){
  const m = String(url||"").match(/(VID[AE][A-Za-z0-9]+)\.shtml/);
  return m ? m[1] : "";
}

// ---------- 列表卡片解析 ----------
// 分类页：#fenye_dianshiju 容器内 <ul id="ul_fenye"> 的 <li>，封面在 img 的 data 属性，src 为空
function parseCategoryItems(html){
  const out = [];
  const seen = new Set();
  let box = String(html||"");
  const bi = box.indexOf('id="fenye_dianshiju"');
  if (bi >= 0){
    const ti = box.indexOf('turn_page_box', bi);
    box = ti > bi ? box.slice(bi, ti) : box.slice(bi);
  }
  const lis = box.match(/<li>[\s\S]*?<\/li>/g) || [];
  for (const li of lis){
    const hm = li.match(/<h3><a\s+(?:title="([^"]*)"\s+)?href="([^"]+)"/) || li.match(/<h3><a[^>]*href="([^"]+)"[^>]*>([^<]*)</);
    if (!hm) continue;
    const vid = pickVideoId(hm[2] || hm[1]);
    if (!vid || seen.has(vid)) continue;
    const im = li.match(/<img[^>]*\bdata="([^"]*)"/) || li.match(/<img[^>]*\bsrc="([^"]*)"/);
    seen.add(vid);
    const href = hm[2] || hm[1];
    const nm = hm[1] && !/^https?:/.test(hm[1]) ? hm[1] : (hm[2] && !/^https?:/.test(hm[2]) ? hm[2] : "");
    out.push({
      vod_id: String(href),
      vod_name: stripTags(nm) || vid,
      vod_pic: fixPic(im ? im[1] : ""),
      vod_remarks: ""
    });
  }
  return out;
}

// 首页：卡片分 .text_box 大图和 <li><div class="img"> 小图两种
// 封面优先 lazy（真图，src 常是占位 img.gif）；标题优先取随后的 .text 区块，alt/title 里可能塞 HTML
function parseHomeItems(html){
  const out = [];
  const seen = new Set();
  const src = String(html||"");
  const blocks = src.split(/(?=<div class="text_box">|<li><div class="img">)/);
  for (const b of blocks){
    const hm = b.match(/<a\s+href="(https?:\/\/[^"]+)"[^>]*>\s*<img\b([\s\S]*?)\/?>/);
    if (!hm) continue;
    const url = hm[1];
    const vid = pickVideoId(url);
    if (!vid || seen.has(vid)) continue;
    // 逐属性解析，避免 alt/title 里的 > 打断整段匹配
    const attrs = {};
    const ar = /([A-Za-z_:][-A-Za-z0-9_:.]*)="([^"]*)"/g;
    let am;
    while ((am = ar.exec(hm[2])) !== null) attrs[am[1].toLowerCase()] = am[2];
    let pic = "";
    for (const key of ["lazy", "data-original", "src", "id"]){
      const p = fixPic(attrs[key] || "");
      if (p && !/\/img\.gif$/i.test(p)) { pic = p; break; }
    }
    // 标题：.text 区块内的第一个锚文本 > alt > title > vid
    let name = "";
    const tm = b.match(/<div class="text">([\s\S]*?)<\/div>/);
    if (tm){
      const ta = tm[1].match(/<a[^>]*>([\s\S]*?)<\/a>/);
      if (ta) name = stripTags(ta[1]);
      if (!name){
        const th = tm[1].match(/<h3[^>]*>([\s\S]*?)<\/h3>/);
        if (th) name = stripTags(th[1]);
      }
    }
    if (!name) name = stripTags(attrs.alt || attrs.title || "");
    // 首页部分卡片标题里夹带「>>>推荐纪录片《…》」引流文案，截掉
    name = name.replace(/[>》]{2,}[\s\S]*$/, "").replace(/\s+/g, " ").trim();
    if (!name) name = vid;
    seen.add(vid);
    out.push({
      vod_id: url,
      vod_name: name.slice(0, 80),
      vod_pic: pic,
      vod_remarks: ""
    });
  }
  return out;
}

// ---------- detail：专辑分集 ----------
async function albumEpisodes(vid){
  const all = [];
  let total = 0;
  for (let p = 1; p <= 20; p++){
    const url = ALBUM_API + "?id=" + encodeURIComponent(vid) + "&serviceId=tvcctv&n=100&p=" + p;
    const j = await fetchJson(url, SITE + "/");
    const data = (j && j.data) || {};
    const list = Array.isArray(data.list) ? data.list : [];
    if (p === 1) total = Number(data.total || 0);
    if (!list.length) break;
    for (const it of list){
      const guid = String(it.guid || "").trim();
      if (!guid) continue;
      all.push({
        guid: guid,
        title: stripTags(it.title || ""),
        pic: fixPic(it.image || ""),
        length: String(it.length || ""),
        brief: stripTags(it.brief || "")
      });
    }
    if (total && all.length >= total) break;
  }
  return all;
}

// 专辑页标题：og:title 最干净，其次 <title>（去掉「_CCTV节目官网-纪录片_央视网(cctv.com)」后缀）
async function pageTitle(url){
  try {
    const html = await fetchText(url, "https://tv.cctv.com/");
    const clean = function(v){
      const t = stripTags(v);
      if (!t || /CCTV\.com\s*-\s*ERROR|404|页面不存在|302 Found/i.test(t)) return "";
      return t;
    };
    const og = html.match(/og:title"\s+content="([^"]*)"/i);
    const ogc = og ? clean(og[1]) : "";
    if (ogc) return ogc;
    const t = html.match(/<title>([\s\S]*?)<\/title>/i);
    if (t) return clean(t[1]).replace(/[_|]CCTV节目官网[\s\S]*$/, "").replace(/[_|]央视网[\s\S]*$/, "").trim();
  } catch (_) {}
  return "";
}

// 专辑名：从分集标题里剥掉「第N集/第N期 副标题」，并跳过宣传片/预告/花絮类分集取名
function albumName(eps){
  const skip = /宣传片|预告|片花|花絮|精彩看点|抢先看/;
  const pick = eps.find(function(e){ return e.title && !skip.test(e.title); }) || eps[0] || {};
  let t = String(pick.title || "").trim();
  t = t.replace(/\s*第\s*[0-9一二三四五六七八九十百零]+\s*[集期话篇回]\s*[\s\S]*$/, "").trim();
  t = t.replace(/\s*[（(]?\s*[0-9]{6,8}\s*[)）]?\s*$/, "").trim();
  return t || String((eps[0] && eps[0].title) || "");
}

// 单集页（VIDE）：页面内联 guid = "32位hex"
async function singleEpisode(vid, pageUrl){
  const html = await fetchText(pageUrl, "https://tv.cctv.com/");
  const g = html.match(/var\s+guid\s*=\s*"([0-9a-f]{32})"/) || html.match(/guid\s*=\s*"([0-9a-f]{32})"/);
  const t = html.match(/<title>([\s\S]*?)<\/title>/);
  const d = html.match(/<meta\s+name=description\s+content="([^"]*)"/i) || html.match(/<div class="video_brief">([^<]*)<\/div>/);
  const len = html.match(/var\s+videolength\s*=\s*"([^"]*)"/);
  if (!g) return [];
  return [{
    guid: g[1],
    title: stripTags(t ? t[1] : vid),
    pic: "",
    length: len ? len[1] : "",
    brief: stripTags(d ? d[1] : "")
  }];
}

// ---------- play ----------
async function resolvePlay(guid){
  const url = PLAY_API + "?pid=" + encodeURIComponent(guid) + "&client=flash&im=0&tsp=1&vn=2051";
  const j = await fetchJson(url, "https://tv.cctv.com/");
  if (!j || String(j.ack) !== "yes") {
    log("warn", "播放接口未返回可用数据 guid=" + guid + " tip=" + String(j && j.tip_msg));
    return null;
  }
  const mf = j.manifest || {};
  return {
    // hls_url 的 master 只声明 450 一档；hls_h5e_url / hls_enc_url 的 master 才是完整码率阶梯
    // （450/850/1200/2000，2000 实测 1920x1080），优先用它们拿阶梯
    masters: [
      String(mf.hls_h5e_url || "").trim(),
      String(mf.hls_enc_url || "").trim(),
      String(mf.hls_enc2_url || "").trim(),
      String(j.hls_url || "").trim()
    ].filter(Boolean),
    title: stripTags(j.title || ""),
    image: fixPic(j.image || "")
  };
}

// 解析 master m3u8，返回按码率从高到低排好的媒体列表绝对地址
// 子列表是根相对路径（/asp/h5e/hls/2000/.../2000.m3u8），必须补 host
function parseMaster(text, masterUrl){
  const lines = String(text || "").split(/\r?\n/);
  const hostM = String(masterUrl).match(/^(https?:\/\/[^/]+)/);
  if (!hostM) return [];
  const host = hostM[1];
  const out = [];
  for (let i = 0; i < lines.length; i++){
    const ln = lines[i].trim();
    if (!ln.startsWith("#EXT-X-STREAM-INF")) continue;
    const bwM = ln.match(/BANDWIDTH=(\d+)/i);
    const rsM = ln.match(/RESOLUTION=(\d+)x(\d+)/i);
    let uri = "";
    for (let k = i + 1; k < lines.length; k++){
      const nx = lines[k].trim();
      if (!nx) continue;
      if (nx.startsWith("#")) break;
      uri = nx;
      break;
    }
    if (!uri) continue;
    const abs = /^https?:\/\//i.test(uri) ? uri : host + (uri.startsWith("/") ? "" : "/") + uri;
    out.push({
      url: abs,
      bandwidth: bwM ? Number(bwM[1]) : 0,
      width: rsM ? Number(rsM[1]) : 0,
      height: rsM ? Number(rsM[2]) : 0
    });
  }
  return out.sort(function(a, b){ return b.bandwidth - a.bandwidth; });
}

function resLabel(v){
  if (!v.height) return "";
  if (v.height >= 1080) return "1080P";
  if (v.height >= 720) return "720P";
  if (v.height >= 540) return "540P";
  if (v.height >= 360) return "360P";
  return "流畅";
}

// 从候选 master 里挑出码率阶梯最全的那个（h5e/enc 通常 4 档，hls_url 只有 1 档）
async function bestLadder(masters){
  let best = null;
  for (const m of masters){
    try {
      const res = await OmniBox.request(m, { headers: { "User-Agent": UA, "Range": "bytes=0-4095" } });
      const st = res && (res.statusCode || res.status);
      const body = (res && typeof res.body === "string") ? res.body : "";
      if (st !== 200 && st !== 206) continue;
      if (!/#EXTM3U/.test(body)) continue;
      const list = parseMaster(body, m);
      if (!list.length) continue;
      if (!best || list.length > best.list.length) best = { master: m, list: list };
      if (list.length >= 4) break;
    } catch (_) {}
  }
  return best;
}

// ---------- handlers ----------
async function home(params, context){
  try {
    log("info", "home 入口 params=" + JSON.stringify(params || {}).slice(0, 160));
    const html = await fetchText(SITE + "/", SITE + "/");
    const list = parseHomeItems(html);
    log("info", "home 返回 " + list.length + " 条");
    return { class: CATS.map(function(c){ return { type_id: c.type_id, type_name: c.type_name }; }), list: list };
  } catch (e) {
    log("error", "home 异常: " + String(e).slice(0, 200));
    return { class: CATS.map(function(c){ return { type_id: c.type_id, type_name: c.type_name }; }), list: [] };
  }
}

async function category(params, context){
  try {
    const p = params || {};
    const catId = String(p.categoryId || p.type_id || p.id || "fl/food");
    const page = Math.max(1, Number(p.page || 1));
    log("info", "category 入口 categoryId=" + catId + " page=" + page);
    const url = SITE + "/doc/list/" + catId + "/index.shtml";
    const html = await fetchText(url, SITE + "/");
    let list = parseCategoryItems(html);
    log("info", "category 解析 " + list.length + " 条");
    // 站点是前端分页（一次全量），脚本按 30 条/页切给宿主
    const SIZE = 30;
    const pagecount = Math.max(1, Math.ceil(list.length / SIZE));
    const start = (page - 1) * SIZE;
    list = list.slice(start, start + SIZE);
    log("info", "category 返回 " + list.length + " 条，pagecount=" + pagecount);
    return { page: page, pagecount: pagecount, limit: SIZE, total: list.length, list: list };
  } catch (e) {
    log("error", "category 异常: " + String(e).slice(0, 200));
    return { page: 1, pagecount: 1, limit: 30, total: 0, list: [] };
  }
}

async function search(params, context){
  try {
    const p = params || {};
    const wd = String(p.keyword || p.wd || p.key || "").trim();
    const page = Math.max(1, Number(p.page || 1));
    log("info", "search 入口 keyword=" + wd + " page=" + page);
    if (!wd) return { page: 1, pagecount: 1, limit: 20, total: 0, list: [] };
    const url = SEARCH + "/ifsearch.php?page=" + page + "&qtext=" + encodeURIComponent(wd)
      + "&sort=relevance&pageSize=20&type=video";
    const j = await fetchJson(url, SEARCH + "/");
    const arr = (j && Array.isArray(j.list)) ? j.list : [];
    const out = [];
    const seen = new Set();
    for (const it of arr){
      const link = String(it.urllink || "");
      const vid = pickVideoId(link);
      if (!vid || seen.has(vid)) continue;
      seen.add(vid);
      out.push({
        vod_id: link,
        vod_name: stripTags(it.all_title || it.title || "") || vid,
        vod_pic: fixPic(it.imglink || ""),
        vod_remarks: String(it.channel || "")
      });
    }
    const totalpage = Number((j && j.totalpage) || 1);
    log("info", "search 返回 " + out.length + " 条，total=" + String(j && j.total) + " totalpage=" + totalpage);
    return { page: page, pagecount: Math.min(totalpage, 50), limit: 20, total: Number((j && j.total) || out.length), list: out };
  } catch (e) {
    log("error", "search 异常: " + String(e).slice(0, 200));
    return { page: 1, pagecount: 1, limit: 20, total: 0, list: [] };
  }
}

async function detail(params, context){
  try {
    const p = params || {};
    const raw = String(p.videoId || p.vod_id || p.id || "");
    log("info", "detail 入口 videoId=" + raw.slice(0, 120));
    const vid = pickVideoId(raw) || raw;
    if (!vid) return { list: [] };

    let eps = [];
    let name = vid;
    let pic = "";

    if (/^VIDA/i.test(vid)){
      eps = await albumEpisodes(vid);
      if (eps.length) { name = albumName(eps); pic = eps[0].pic; }
      // 专辑页标题更准确（分集标题常只写「第N集 副标题」）
      const pageUrl0 = /^https?:\/\//.test(raw) ? raw : ("https://tv.cctv.com/" + vid + ".shtml");
      const pt = await pageTitle(pageUrl0);
      if (pt) name = pt;
    }
    if (!eps.length){
      // VIDE 单集：vod_id 本身是详情页 URL，直接解析页面内联 guid
      const pageUrl = /^https?:\/\//.test(raw) ? raw : ("https://tv.cctv.com/" + vid + ".shtml");
      const got = await singleEpisode(vid, pageUrl);
      if (got.length) { eps = got; name = got[0].title; pic = got[0].pic; }
    }

    if (!eps.length){
      log("warn", "detail 未取到分集（源站可能已下线该条目）videoId=" + vid);
      return { list: [] };
    }

    const episodes = eps.map(function(e, i){
      return {
        name: String(e.title || ("第" + (i + 1) + "集")),
        playId: "jishi|" + String(e.guid),
        _pic: e.pic,
        _len: e.length
      };
    });

    const VOD = {
      vod_id: vid,
      vod_name: String(name || vid),
      vod_pic: String(pic || ""),
      vod_remarks: eps.length > 1 ? (eps.length + "集") : (eps[0].length || ""),
      vod_content: String(eps[0].brief || ""),
      type_name: "纪录片",
      vod_year: "",
      vod_area: "中国大陆",
      vod_lang: "国语",
      vod_play_sources: [{ name: "纪实", episodes: episodes }]
    };

    // 统一归一化：宿主 Go 端 SpiderEpisode.name 必须是 string
    try {
      for (const s of VOD.vod_play_sources){
        s.name = String(s.name || "纪实");
        for (const ep of s.episodes){
          ep.name = String(ep.name || "");
          ep.playId = String(ep.playId || "");
        }
      }
      VOD.vod_name = String(VOD.vod_name || vid);
      VOD.vod_pic = String(VOD.vod_pic || "");
      VOD.vod_remarks = String(VOD.vod_remarks || "");
      VOD.vod_content = String(VOD.vod_content || "");
      VOD.type_name = String(VOD.type_name || "纪录片");
    } catch (e) {
      log("error", "detail 归一化失败: " + String(e).slice(0, 160));
    }

    log("info", "detail 返回 " + VOD.vod_name + " 共 " + episodes.length + " 集");
    return { list: [VOD] };
  } catch (e) {
    log("error", "detail 异常: " + String(e).slice(0, 200));
    return { list: [] };
  }
}

async function play(params, context){
  const p = params || {};
  const raw = String(p.playId || p.id || "");
  log("info", "play 入口 playId=" + raw.slice(0, 120));
  const m = raw.match(/jishi\|([0-9a-f]{32})/) || raw.match(/([0-9a-f]{32})/);
  if (!m) {
    log("warn", "play 无法解析 guid: " + raw.slice(0, 80));
    return { urls: [], flag: "纪实", header: { "User-Agent": UA }, parse: 0 };
  }
  const guid = m[1];
  const r = await resolvePlay(guid);
  if (!r){
    return { urls: [], flag: "纪实", header: { "User-Agent": UA }, parse: 0 };
  }
  const ladder = await bestLadder(r.masters);
  if (!ladder || !ladder.list.length){
    log("warn", "play 未取到码率阶梯 guid=" + guid);
    return { urls: [], flag: "纪实", header: { "User-Agent": UA }, parse: 0 };
  }
  // 码率从高到低；1080P/720P 排在前面（宿主默认取 urls[0]）
  const urls = ladder.list.map(function(v, i){
    const lab = resLabel(v);
    const mbps = v.bandwidth ? (v.bandwidth / 1000000).toFixed(1) + "M" : "";
    const nm = "纪实" + (lab || "HLS") + (mbps ? "·" + mbps : "") + (i === 0 ? "" : "备" + i);
    return { name: nm, url: v.url };
  });
  log("info", "play 返回 " + urls.length + " 档（最高 " + (resLabel(ladder.list[0]) || "?") + "），首条=" + urls[0].url.slice(0, 110));
  return { urls: urls, flag: "纪实", header: { "User-Agent": UA }, parse: 0 };
}

// play 兜底：任何异常都返回结构合法的空结果，避免宿主报「解析播放响应失败」
async function playSafe(params, context){
  try {
    const r = await play(params, context);
    if (!r || typeof r !== "object") return { urls: [], flag: "纪实", header: { "User-Agent": UA }, parse: 0 };
    if (!Array.isArray(r.urls)) r.urls = [];
    if (!r.header) r.header = { "User-Agent": UA };
    if (typeof r.parse !== "number") r.parse = 0;
    return r;
  } catch (e) {
    log("error", "play 异常: " + String(e).slice(0, 200));
    return { urls: [], flag: "纪实", header: { "User-Agent": UA }, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play: playSafe };
runner.run(module.exports);
