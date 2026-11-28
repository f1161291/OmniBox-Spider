/**
 * @name 茶杯虎
 * @version 1.0.0
 * @description OmniBox Spider for cuptgr.com（茶杯虎，maccms+mizhiady 模板）；home/category/search 解析影片卡片，detail 按 player_name 线路 tab 拆多条播放源，play 抓 /play/id-sid-nid.html 从 player_aaaa 提取 m3u8 直链直接 parse:0
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/茶杯虎.js

const OmniBox = (function(){try{return require('omnibox_sdk');}catch(_){return {log(l,m){try{process.stderr.write(`[${l}] ${m}\n`);}catch(_){}}};}})();
const runner = (function(){try{return require('spider_runner');}catch(_){return {run(){}};}})();

const SITE = "https://cuptgr.com";
const UA   = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

// 全局日志规则：主链路必须调用 OmniBox.log（终端调试面板只采集它）；同时写 stderr 供本地诊断。绝不写 stdout。
function log(level, msg){
  const line = "[茶杯虎][" + level + "] " + msg;
  try { process.stderr.write(line + "\n"); } catch (_) {}
  try { Promise.resolve(OmniBox.log(level, line)).catch(function(){}); } catch (_) {}
}

const CATS = [
  {type_id:"1", type_name:"电影"},
  {type_id:"2", type_name:"连续剧"},
  {type_id:"3", type_name:"综艺"},
  {type_id:"4", type_name:"动漫"}
];

function b64(s){ return Buffer.from(String(s),"utf8").toString("base64"); }
function unb64(s){ try { return Buffer.from(String(s),"base64").toString("utf8"); } catch (_) { return ""; } }

async function fetchHtml(url){
  log("info", "fetch " + url);
  const res = await OmniBox.request(url, { headers: { "User-Agent": UA, "Referer": SITE + "/" } });
  return (res && typeof res.body === "string") ? res.body : "";
}

function stripTags(s){ return String(s||"").replace(/<[^>]*>/g,"").replace(/&nbsp;/g," ").trim(); }

// 影片卡片：mizhiady 模板用 .myui-vodbox-content 块，块内 a[href=/detail/N.html] + img[alt=片名]
function parseCards(html){
  const out = [];
  const seen = new Set();
  const parts = String(html).split(/<div class="myui-vodbox-content">/);
  for (let i = 1; i < parts.length; i++){
    const block = parts[i];
    const idM  = block.match(/href="\/detail\/(\d+)\.html"/);
    if (!idM) continue;
    const id = idM[1];
    if (seen.has(id)) continue;
    const imgM = block.match(/<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"/);
    if (!imgM) continue;
    seen.add(id);
    const tagM = block.match(/class="tag text-overflow"[^>]*>\s*([^<]+)</);
    out.push({
      vod_id: id,
      vod_name: imgM[2].trim(),
      vod_pic: imgM[1],
      vod_remarks: tagM ? tagM[1].trim() : ""
    });
  }
  // 兜底：首页轮播等无标准块时，取 swiper-lazy 的 title
  if (!out.length){
    const re = /<a[^>]+href="\/detail\/(\d+)\.html"[^>]*title="([^"]+)"/g;
    let m;
    while ((m = re.exec(html))){
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      out.push({ vod_id: m[1], vod_name: m[2].trim(), vod_pic: "", vod_remarks: "" });
    }
  }
  return out;
}

async function home(params, context){
  log("info", "home");
  let list = [];
  try {
    const html = await fetchHtml(SITE + "/");
    list = parseCards(html);
  } catch (e) { log("error", "home err " + e); }
  log("info", "home cards=" + list.length);
  return { class: CATS, list: list };
}

async function category(params, context){
  const tid = String(params.categoryId || params.tid || params.type_id || "1");
  const pg  = Number(params.page) || 1;
  const cat = CATS.some(function(c){ return c.type_id === tid; }) ? tid : "1";
  let list = [];
  let pagecount = pg;
  try {
    const url = SITE + "/type/" + cat + (pg > 1 ? ("-" + pg) : "") + ".html";
    const html = await fetchHtml(url);
    list = parseCards(html);
    const pgM = html.match(/pages:\s*"(\d+)"/);
    if (pgM) pagecount = parseInt(pgM[1], 10) || pg;
    else pagecount = pg + (list.length >= 20 ? 100 : 0);
  } catch (e) { log("error", "category err " + e); }
  log("info", "category cat=" + cat + " page=" + pg + " cards=" + list.length + " pagecount=" + pagecount);
  return { page: pg, pagecount: pagecount, total: pagecount * 20, list: list };
}

async function search(params, context){
  const wd = String(params.keyword || params.wd || params.searchKey || "").trim();
  const pg = Number(params.page) || 1;
  log("info", "search wd=" + wd + " page=" + pg);
  if (!wd) return { list: [], page: pg, pagecount: 1, total: 0 };
  let list = [];
  try {
    let url = SITE + "/search/-------------.html?wd=" + encodeURIComponent(wd);
    if (pg > 1) url += "&page=" + pg;
    const html = await fetchHtml(url);
    list = parseCards(html);
  } catch (e) { log("error", "search err " + e); }
  log("info", "search cards=" + list.length);
  return { list: list, page: pg, pagecount: list.length ? pg + 1 : pg, total: list.length };
}

async function detail(params, context){
  const id = String(params.videoId || params.id || "");
  log("info", "detail id=" + id);
  if (!id) return { list: [] };
  try {
    const html = await fetchHtml(SITE + "/detail/" + id + ".html");

    const titleM = html.match(/<h1[^>]*class="title"[^>]*>([^<]+)<\/h1>/);
    const picM   = html.match(/<img[^>]+src="([^"]+\/poster)"[^>]*\/>/) || html.match(/<img[^>]+src="([^"]+)"[^>]*alt="[^"]*"/);
    const dirM   = html.match(/导演:<\/div>\s*([^<]+)/);
    const actM   = html.match(/主演:<\/div>\s*([^<]+)/);
    const introM = html.match(/class="wrapper_more_text"[^>]*>([\s\S]{0,800}?)<\/div>/);
    const yearM  = html.match(/class="item-top">(20\d\d-\d\d-\d\d)<\/div>/);

    // 播放线路 tab：<li class="swiper-slide player_name"><a href="#playlistN" ...>线路名</a></li>
    const lineNames = [];
    const lineRe = /player_name"[^>]*>\s*<a[^>]*href="#playlist(\d+)"[^>]*>([^<]+)<\/a>/g;
    let lm;
    while ((lm = lineRe.exec(html))) lineNames.push({ key: lm[1], name: lm[2].trim() });

    // 分集：每个 <div id="playlistN" ...> 块内 <div class="listitem"><a href="/play/id-sid-nid.html">集名</a>
    const sources = [];
    const froms = [];
    const urls = [];
    const seenLine = new Set();
    for (const line of lineNames){
      if (seenLine.has(line.key)) continue;
      seenLine.add(line.key);
      const blockRe = new RegExp('id="playlist' + line.key + '"[\\s\\S]*?(?=<div id="playlist|<\\/div>\\s*<\\/div>\\s*<\\/div>|$)');
      const bm = html.match(blockRe);
      if (!bm) continue;
      const eps = [];
      const epRe = /href="\/play\/(\d+)-(\d+)-(\d+)\.html"[^>]*>([^<]+)</g;
      let em;
      const seenEp = new Set();
      while ((em = epRe.exec(bm[0]))){
        const k = em[2] + "-" + em[3];
        if (seenEp.has(k)) continue;
        seenEp.add(k);
        const playId = b64(JSON.stringify({ id: em[1], sid: em[2], nid: em[3], line: line.name }));
        eps.push({ name: em[4].trim(), playId: playId });
      }
      if (!eps.length) continue;
      const lineName = lineNames.length === 1 ? line.name : line.name;
      sources.push({ name: lineName, episodes: eps });
      froms.push(lineName);
      urls.push(eps.map(function(x){ return x.playId; }).join("#"));
    }
    // 兜底：没解析到线路 tab 时，从任意 /play/ 链接造一条
    if (!sources.length){
      const anyRe = /href="\/play\/(\d+)-(\d+)-(\d+)\.html"[^>]*>([^<]+)</g;
      const eps = [];
      let am;
      while ((am = anyRe.exec(html))){
        const playId = b64(JSON.stringify({ id: am[1], sid: am[2], nid: am[3], line: "默认" }));
        eps.push({ name: am[4].trim(), playId: playId });
      }
      if (eps.length){
        sources.push({ name: "默认", episodes: eps });
        froms.push("默认");
        urls.push(eps.map(function(x){ return x.playId; }).join("#"));
      }
    }

    const vod = {
      vod_id: id,
      vod_name: titleM ? titleM[1].trim() : "未知",
      vod_pic: picM ? picM[1] : "",
      vod_year: yearM ? yearM[1].slice(0,4) : "",
      vod_actor: actM ? actM[1].trim() : "",
      vod_director: dirM ? dirM[1].trim() : "",
      vod_content: introM ? stripTags(introM[1]) : "",
      vod_play_from: froms.join("$$$"),
      vod_play_url: urls.join("$$$"),
      vod_play_sources: sources
    };
    log("info", "detail " + vod.vod_name + " lines=" + sources.length);
    return { list: [vod] };
  } catch (e) { log("error", "detail err " + e); return { list: [] }; }
}

function isMediaUrl(u){ return /\.(m3u8|mp4|flv|ts|mkv)(\?|$)/i.test(String(u||"")) || /\/m3u8(\?|$)/i.test(String(u||"")); }

async function play(params, context){
  const raw = String(params.playId || params.id || "");
  log("info", "play playId=" + raw.slice(0, 100));
  let meta = {};
  try { meta = JSON.parse(unb64(raw)); } catch (_) {}
  let id = String(meta.id || "");
  const sid = String(meta.sid || "1");
  const nid = String(meta.nid || "1");
  const flag = meta.line || "茶杯虎";

  // 兼容直接传 /play/id-sid-nid.html 或裸 id
  if (!id){
    const pm = raw.match(/\/play\/(\d+)-(\d+)-(\d+)\.html/);
    if (pm){ id = pm[1]; }
    else if (/^\d+$/.test(raw)) id = raw;
  }

  let mediaUrl = "";
  if (id){
    try {
      const playUrl = SITE + "/play/" + id + "-" + sid + "-" + nid + ".html";
      const html = await fetchHtml(playUrl);
      const am = html.match(/var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
      if (am){
        try {
          const info = JSON.parse(am[1]);
          if (info && info.url) mediaUrl = String(info.url);
        } catch (_) {}
        if (!mediaUrl){
          const um = am[1].match(/"url"\s*:\s*"([^"]+)"/);
          if (um) mediaUrl = um[1].replace(/\\\//g,"/");
        }
      }
      // 兜底正则：直接从页面抓 m3u8/mp4
      if (!mediaUrl){
        const mm = html.match(/https?:\\?\/\\?\/[^"'<>\s]+\.m3u8[^"'<>\s]*/i) || html.match(/https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/i);
        if (mm) mediaUrl = mm[0].replace(/\\\//g,"/");
      }
    } catch (e) { log("error", "play fetch err " + e); }
  }

  if (isMediaUrl(mediaUrl)){
    log("info", "play 直链 parse:0 " + mediaUrl.slice(0, 100));
    return { urls: [{ name: meta.line || "播放", url: mediaUrl }], flag: flag, parse: 0, header: { "User-Agent": UA, "Referer": SITE + "/" } };
  }

  // player_aaaa 里是平台播放页（优酷/爱奇艺等）：嗅探拿真实直链
  if (mediaUrl && typeof OmniBox.sniffVideo === "function"){
    try {
      log("info", "play 嗅探平台页 " + mediaUrl.slice(0, 80));
      const sniffed = await OmniBox.sniffVideo(mediaUrl, { "User-Agent": UA, "Referer": SITE + "/" });
      const su = sniffed && (sniffed.url || (typeof sniffed === "string" ? sniffed : ""));
      if (su && isMediaUrl(su)){
        log("info", "play 嗅探命中 parse:0 " + String(su).slice(0, 100));
        return { urls: [{ name: meta.line || "播放", url: String(su) }], flag: flag, parse: 0, header: { "User-Agent": UA, "Referer": SITE + "/" } };
      }
    } catch (e) { log("error", "play sniff err " + e); }
  }

  // 拿不到直链：回播放页交宿主 parse:1（非 ok影视端需宿主自行解析）
  const fallback = SITE + "/play/" + id + "-" + sid + "-" + nid + ".html";
  log("info", "play 回落 parse:1 " + fallback);
  return { urls: [{ name: "播放", url: fallback }], flag: flag, parse: 1, header: { "User-Agent": UA, "Referer": SITE + "/" } };
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
