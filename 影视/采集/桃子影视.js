/**
 * @name 桃子影视
 * @version 1.0.7
 * @description OmniBox Spider for taozi007.com（桃子影视）；home/category/search 解析卡片，detail 从 DPlayer video.pic 取真实封面并按 video_data 拆多集到单一「云播」线路，play 对 /videov/embed/*.m3u8 兼容两类行为（旧：302 location 跳真实 CDN，新：200 直返 m3u8 正文，master 解析最高带宽变体 / media 直接 parse:0）并做 400/502 重试 + 重拉详情换 embed 哈希；302 跳出的 CDN 清单多为相对分片，直连返回不带 header（走客户端 CORS，避免宿主 proxy-play 把相对路径解析错），embed 自身 200 清单无 ACAO 才带 header 走代理；嗅探/parse:1 兜底；SDK 缺失时内置本地调试兜底（stderr 出日志、stdin/argv 驱动）
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/桃子影视.js

// 宿主运行：用 omnibox_sdk / spider_runner；本地调试终端缺失这两个模块时，下面提供
// 纯 node 内置模块的实现，保证 handler 真的会被调用、OmniBox.log 有输出、请求能发出。
const __localDebug = (function(){
  let sdk, runner;
  try { sdk = require('omnibox_sdk'); } catch (_) {}
  try { runner = require('spider_runner'); } catch (_) {}
  return { sdk: sdk, runner: runner, debug: !sdk || !runner };
})();

const OmniBox = (function(){
  if (__localDebug.sdk) return __localDebug.sdk;
  const https = require('https');
  const http = require('http');
  function request(url, options){
    options = options || {};
    return new Promise(function(resolve, reject){
      try {
        const u = new URL(String(url));
        const mod = u.protocol === 'http:' ? http : https;
        const headers = Object.assign({ 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/html,*/*' }, options.headers || {});
        const req = mod.request(u, { method: options.method || 'GET', headers: headers }, function(res){
          const chunks = [];
          res.on('data', function(c){ chunks.push(c); });
          // 对齐 SDK 契约：statusCode/headers/body，且不自动跟随 3xx（由脚本自己解 location）
          res.on('end', function(){ resolve({ statusCode: res.statusCode, headers: res.headers || {}, body: Buffer.concat(chunks).toString('utf8') }); });
        });
        req.on('error', reject);
        if (options.body) req.write(options.body);
        req.end();
      } catch (e) { reject(e); }
    });
  }
  return {
    // 本地调试模式下 log 双写到 stderr（宿主 OmniBox.log 由宿主自己负责）
    log: function(level, msg){},
    request: request
  };
})();

const runner = (function(){
  if (__localDebug.runner) return __localDebug.runner;
  return {
    run: function(handlers){
      if (!__localDebug.debug || require.main !== module) return; // 被宿主 require 时不抢控制台
      (async function(){
        let payload = {};
        const argv = process.argv.slice(2);
        if (argv.length && argv[0].charAt(0) !== '{'){
          payload = { method: argv[0], params: argv[1] ? JSON.parse(argv[1]) : {}, context: { from: 'local-debug' } };
        } else {
          let input = argv.join(' ') || '';
          if (!input){
            input = await new Promise(function(resolve){
              let buf = '';
              process.stdin.setEncoding('utf8');
              process.stdin.on('data', function(c){ buf += c; });
              process.stdin.on('end', function(){ resolve(buf); });
            });
          }
          try { payload = JSON.parse(input.trim() || '{}'); } catch (e) {
            process.stderr.write('[local-debug] invalid json: ' + e.message + '\n');
            return;
          }
        }
        const method = payload.method || 'home';
        const fn = handlers && handlers[method];
        if (typeof fn !== 'function'){
          process.stderr.write('[local-debug] unknown method: ' + method + '\n');
          return;
        }
        try {
          const result = await fn(payload.params || {}, payload.context || {});
          process.stdout.write(JSON.stringify(result) + '\n');
        } catch (e) {
          process.stderr.write('[local-debug] ' + method + ' error: ' + (e && e.stack || e) + '\n');
        }
      })();
    }
  };
})();

const SITE = "https://www.taozi007.com";
const UA   = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

function log(level, msg){
  const line = "[桃子影视][" + level + "] " + msg;
  try { process.stderr.write(line + "\n"); } catch (_) {}
  try { Promise.resolve(OmniBox.log(level, line)).catch(function(){}); } catch (_) {}
}

const CATS = [
  {type_id:"9fc13bb4e453e8f0e5b0533f2a263201", type_name:"大陆剧"},
  {type_id:"fca59eb52fec82d87a9689a761eef3b1", type_name:"日剧"},
  {type_id:"e7cd621e0e858c501d08e059d224c929", type_name:"欧美剧"},
  {type_id:"c5c7d69108fbb3613e18fe5edd37748c", type_name:"动漫"},
  {type_id:"3d4bc141b1117689d536e44fbb6574fd", type_name:"体育"},
  {type_id:"2b496b2ef8d6134d8a7f587ccaa9d9db", type_name:"内地剧"},
  {type_id:"097ee5fadd3c31a67ba0163cc5db286d", type_name:"中国动漫"},
  {type_id:"185ade3a939ab97536c0a65cfd5e1997", type_name:"日本动漫"},
  {type_id:"e2087efa9115c89e3bf74291b8c5a9d9", type_name:"体育赛事"},
  {type_id:"6f6cea8995ffcdc7924774534ec6a0fd", type_name:"国产剧"},
  {type_id:"b120b3c698897d5b546bdb8373a6e2ff", type_name:"港台综艺"},
  {type_id:"502c7bc66b02d932a9bad3353736bae8", type_name:"台湾剧"},
  {type_id:"e817ad62667c99b9f5009590dfe02182", type_name:"大陆综艺"}
];

function b64(s){ return Buffer.from(String(s),"utf8").toString("base64"); }
function unb64(s){ try { return Buffer.from(String(s),"base64").toString("utf8"); } catch (_) { return ""; } }

async function fetchHtml(url){
  log("info", "fetch " + url);
  const res = await OmniBox.request(url, { headers: { "User-Agent": UA, "Referer": SITE + "/" } });
  return (res && typeof res.body === "string") ? res.body : "";
}

function stripTags(s){ return String(s||"").replace(/<[^>]*>/g,"").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").trim(); }
function absUrl(u){
  const s = String(u||"").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (s.indexOf("//") === 0) return "https:" + s;
  if (s.charAt(0) === "/") return SITE + s;
  return SITE + "/" + s;
}

// 卡片：<a class="card" href="/video/{hex}.html"> <div class="img"><span class="label label-warning">云播:N</span><img ... data-original="{pic}" alt="{name}"> ... <div class="caption">{name}</div>
function parseCards(html){
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*class="card"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(String(html)))){
    const tag = m[0].slice(0, m[0].indexOf(">") + 1);
    const block = m[1];
    const idM = tag.match(/href="\/video\/([0-9a-f]{16,})\.html"/);
    if (!idM) continue;
    const id = idM[1];
    if (seen.has(id)) continue;
    const imgM = block.match(/data-original="([^"]+)"[^>]*alt="([^"]*)"/);
    const capM = block.match(/class="caption"[^>]*>\s*([^<]+)/);
    const headM = block.match(/card-heading"[^>]*>\s*<strong>([^<]+)/);
    const remarkM = block.match(/class="label label-warning"[^>]*>\s*([^<]+)/);
    const name = (imgM ? imgM[2] : (capM ? capM[1] : (headM ? headM[1] : ""))).trim();
    if (!name) continue;
    seen.add(id);
    out.push({
      vod_id: id,
      vod_name: name,
      vod_pic: imgM ? absUrl(imgM[1]) : "",
      vod_remarks: remarkM ? stripTags(remarkM[1]) : ""
    });
  }
  return out;
}

// 分页：data-rec-total / data-rec-per-page
function parsePageInfo(html, cur){
  const totalM = html.match(/data-rec-total="(\d+)"/);
  const perM   = html.match(/data-rec-per-page="(\d+)"/);
  if (totalM && perM){
    const total = parseInt(totalM[1],10) || 0;
    const per = parseInt(perM[1],10) || 55;
    return { page: cur, pagecount: Math.max(1, Math.ceil(total/per)), total: total };
  }
  return { page: cur, pagecount: cur + 1, total: 0 };
}

async function home(params, context){
  log("info", "home");
  let list = [];
  try { list = parseCards(await fetchHtml(SITE + "/")); }
  catch (e) { log("error", "home err " + e); }
  log("info", "home cards=" + list.length);
  return { class: CATS, list: list };
}

async function category(params, context){
  const tid = String(params.categoryId || params.tid || params.type_id || CATS[0].type_id);
  const pg = Number(params.page) || 1;
  let list = [];
  let pgInfo = { page: pg, pagecount: pg, total: 0 };
  try {
    const url = SITE + "/type/" + encodeURIComponent(tid) + ".html?page=" + pg;
    const html = await fetchHtml(url);
    list = parseCards(html);
    pgInfo = parsePageInfo(html, pg);
  } catch (e) { log("error", "category err " + e); }
  log("info", "category tid=" + tid + " page=" + pg + " cards=" + list.length + " pagecount=" + pgInfo.pagecount);
  return { page: pgInfo.page, pagecount: pgInfo.pagecount, total: pgInfo.total, list: list };
}

async function search(params, context){
  const wd = String(params.keyword || params.wd || params.searchKey || "").trim();
  const pg = Number(params.page) || 1;
  log("info", "search wd=" + wd + " page=" + pg);
  if (!wd) return { list: [], page: pg, pagecount: 1, total: 0 };
  let list = [];
  let pgInfo = { page: pg, pagecount: pg, total: 0 };
  try {
    const url = SITE + "/search/?wd=" + encodeURIComponent(wd) + "&page=" + pg;
    const html = await fetchHtml(url);
    list = parseCards(html);
    pgInfo = parsePageInfo(html, pg);
  } catch (e) { log("error", "search err " + e); }
  log("info", "search cards=" + list.length + " pagecount=" + pgInfo.pagecount);
  return { list: list, page: pgInfo.page, pagecount: pgInfo.pagecount, total: pgInfo.total };
}

// video_data: ["第01集$/videov/embed/xxx.m3u8", ...]
function parseVideoData(html){
  const out = [];
  const m = html.match(/const\s+video_data\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!m) return out;
  const items = m[1].match(/"([^"]*\$\/videov\/embed\/[^"]+)"/g) || [];
  for (let i = 0; i < items.length; i++){
    const raw = items[i].replace(/^"|"$/g, "");
    const idx = raw.indexOf("$");
    if (idx < 0) continue;
    out.push({ name: raw.slice(0, idx).trim() || ("第" + (i+1) + "集"), url: raw.slice(idx + 1).trim() });
  }
  return out;
}

async function detail(params, context){
  const id = String(params.videoId || params.id || "").trim();
  log("info", "detail id=" + id);
  if (!id) return { list: [] };
  try {
    const html = await fetchHtml(SITE + "/video/" + id + ".html");
    const titleM = html.match(/<h1>([^<]+)<\/h1>/) || html.match(/property="og:title"[^>]*content="([^"]+)"/);
    const descM  = html.match(/property="og:description"[^>]*content="([^"]*)"/);
    const introM = html.match(/id="collapseExample1"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/);
    const yearM  = html.match(/href="\/year\/(\d{4})\.html"/);
    const areaM  = html.match(/href="\/area\/[0-9a-f]+\.html"[^>]*>([^<]+)</);
    const genreArr = [];
    const genreRe = /href="\/class\/[0-9a-f]+\.html"[^>]*>([^<]+)</g;
    let gm;
    while ((gm = genreRe.exec(html))) genreArr.push(gm[1].trim());
    const title = titleM ? stripTags(titleM[1]) : "未知";

    // 真实封面在 DPlayer 初始化的 video.pic 里（形如 pic: 'https:\/\/v2.xxx\/light\/...jpg'），
    // og:image 是通用占位图 videov_image.png，不能用。依次兜底：DPlayer pic > 同名片卡图 > og:image。
    let pic = "";
    const dplayerPic = html.match(/\bpic\s*:\s*['"]([^'"]+)['"]/);
    if (dplayerPic){
      pic = absUrl(String(dplayerPic[1]).replace(/\\\//g, "/").replace(/\\u002F/gi, "/"));
      log("info", "detail dplayer pic=" + pic.slice(0, 120));
    }
    if (!pic){
      const imgRe = /data-original="([^"]+)"[^>]*alt="([^"]*)"/g;
      let im;
      while ((im = imgRe.exec(html))){
        if (stripTags(im[2]) === title){ pic = absUrl(im[1]); break; }
      }
    }
    if (!pic){
      const ogImg = html.match(/property="og:image"[^>]*content="([^"]+)"/);
      if (ogImg && ogImg[1].indexOf("videov_image") < 0) pic = absUrl(ogImg[1]);
    }

    const intro = introM ? stripTags(introM[1]) : (descM ? stripTags(descM[1].replace(/,[^,]*$/, "")) : "");
    const year = yearM ? yearM[1] : "";

    const eps = parseVideoData(html);
    const episodes = [];
    for (let i = 0; i < eps.length; i++){
      const meta = { sid: id, fid: id + "#云播#" + (i+1), v: title, e: eps[i].name, i: i+1, line: "云播", url: absUrl(eps[i].url) };
      const playId = eps[i].url + "|||" + b64(JSON.stringify(meta));
      episodes.push({ name: eps[i].name, playId: playId });
    }

    const sources = episodes.length ? [{ name: "云播", episodes: episodes }] : [];
    const vod = {
      vod_id: id,
      vod_name: title,
      vod_pic: pic,
      vod_year: year,
      vod_area: areaM ? areaM[1].trim() : "",
      vod_type: genreArr.join(","),
      vod_content: intro,
      vod_play_from: sources.length ? "云播" : "",
      vod_play_url: sources.length ? episodes.map(function(x){ return x.name + "$" + x.playId; }).join("#") : "",
      vod_play_sources: sources
    };
    log("info", "detail " + title + " episodes=" + episodes.length);
    return { list: [vod] };
  } catch (e) { log("error", "detail err " + e); return { list: [] }; }
}

function isMediaUrl(u){ return /\.(m3u8|mp4|flv|ts|mkv)(\?|$)/i.test(String(u||"")) || /\/m3u8(\?|$)/i.test(String(u||"")); }

// 站点 /videov/embed/*.m3u8 曾有两类行为：
//   ① 302 location → 真实 CDN 直链（旧）
//   ② 直接 200 返回 m3u8 正文（2026-12 起实测：3966 行纯 ts 分片、无 master）
// 旧脚本只认 3xx，行为②下落 parse:1、宿主嗅探失败 → ExoPlayer BAD_HTTP_STATUS。
// 这里两类都覆盖：3xx 跟 location；200 + m3u8 正文则识别 master/media，
// master 解析最高带宽变体、media 直接把该 URL 当可播清单返回（parse:0）。
function pickMasterVariant(body, baseUrl){
  const lines = String(body || "").split(/\r?\n/);
  let best = "", bestBw = -1;
  for (let i = 0; i < lines.length; i++){
    const m = lines[i].match(/#EXT-X-STREAM-INF:[^\r\n]*BANDWIDTH=(\d+)/i);
    if (!m) continue;
    const bw = Number(m[1]) || 0;
    let j = i + 1;
    while (j < lines.length && (!lines[j] || /^#/.test(lines[j]))) j++;
    if (j >= lines.length) break;
    const uri = lines[j].trim();
    if (bw > bestBw && uri){ bestBw = bw; best = uri; }
  }
  if (!best) return "";
  try { return new URL(best, baseUrl).href; } catch (_) { return best; }
}

async function resolveEmbedRedirect(rawUrl, header){
  let url = String(rawUrl || "");
  for (let hop = 0; hop < 5 && url; hop++){
    const res = await OmniBox.request(url, { method: "GET", headers: header });
    const code = Number(res && res.statusCode) || 0;
    const headers = (res && res.headers) || {};
    const body = (res && res.body) || "";
    let loc = headers.location || headers.Location || "";
    if (Array.isArray(loc)) loc = loc[0] || "";
    if ([301,302,303,307,308].indexOf(code) >= 0 && loc){
      const next = new URL(loc, url).href;
      log("info", "play redirect " + code + " -> " + next.slice(0, 120));
      url = next;
      continue;
    }
    // 200 + m3u8 正文：embed 本身就是可播清单（站点新行为）
    if (code === 200 && /#EXTM3U/.test(body)){
      if (/#EXT-X-STREAM-INF/.test(body)){
        const variant = pickMasterVariant(body, url);
        if (variant){
          log("info", "play master 清单已解析 → " + variant.slice(0, 120));
          return { url: variant, statusCode: code, isPlaylist: true };
        }
      }
      if (/#EXTINF/.test(body)){
        log("info", "play embed 直返 media 清单 parse:0 " + url.slice(0, 110));
        return { url: url, statusCode: code, isPlaylist: true };
      }
    }
    return { url: url, statusCode: code, body: body };
  }
  return { url: url, statusCode: 0, body: "" };
}

function sleepMs(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }

function embedPlayable(resolved){
  if (!resolved || !resolved.url) return false;
  if (resolved.isPlaylist && isMediaUrl(resolved.url)) return true;
  if (String(resolved.url).indexOf("/videov/embed/") < 0 && isMediaUrl(resolved.url)) return true;
  return false;
}

// embed 网关会随机 400/502（同一 hash 短时稳定失败）：先同 URL 重试 1 次，再重拉详情页换新 embed 哈希重试，最后同 URL 再试
async function resolveEmbedWithRetry(embedUrl, header, meta){
  let cur = embedUrl;
  let last = null;
  for (let attempt = 0; attempt < 5; attempt++){
    if (attempt === 2 && meta && meta.sid){
      try {
        const html = await fetchHtml(SITE + "/video/" + meta.sid + ".html");
        const eps = parseVideoData(html);
        const idx = Math.max(0, (Number(meta.i) || 1) - 1);
        const pick = eps[idx] || eps[0];
        if (pick && pick.url){
          const nu = absUrl(pick.url);
          if (nu !== cur){ cur = nu; log("info", "play 重拉详情换 embed " + nu.slice(0, 110)); }
        }
      } catch (e) { log("warn", "play 重拉详情失败 " + e); }
    }
    try {
      const r = await resolveEmbedRedirect(cur, header);
      last = r;
      if (embedPlayable(r)){
        log("info", "play embed 第" + (attempt + 1) + "次成功 status=" + r.statusCode);
        return r;
      }
      log("warn", "play embed 第" + (attempt + 1) + "次失败 status=" + (r && r.statusCode));
    } catch (e) {
      log("warn", "play embed 第" + (attempt + 1) + "次异常 " + e);
    }
    await sleepMs(400 + attempt * 300);
  }
  return last || { url: cur, statusCode: 0, body: "" };
}

// embed 自身返回的 200 清单没有 ACAO（浏览器直连会被 CORS 拦），必须带 header 让宿主 proxy-play 代取；
// 302 跳出的 CDN 清单（play.ly166.com:65、v5.ppqrrs.com 等）多为相对分片（/videos/.../x.jpeg），
// 必须客户端直连（CDN 带 ACAO *），否则 hls.js 会拿宿主代理 URL 作 base 解析相对分片导致全 404
function isEmbedHostUrl(u){
  try { return new URL(u).host === new URL(SITE).host; } catch (_) { return String(u || "").indexOf("/videov/embed/") >= 0; }
}

async function play(params, context){
  const raw = String(params.playId || params.id || "").trim();
  log("info", "play playId=" + raw.slice(0, 120));
  let targetUrl = "";
  let meta = {};
  const sep = raw.indexOf("|||");
  if (sep > 0){
    targetUrl = raw.slice(0, sep);
    meta = JSON.parse(unb64(raw.slice(sep + 3)) || "{}");
  } else if (raw.indexOf("${") === 0 || raw.indexOf("$") > 0 && raw.indexOf("/videov/embed/") > 0){
    const idx = raw.indexOf("$");
    targetUrl = raw.slice(idx + 1);
  } else {
    targetUrl = raw;
  }
  targetUrl = absUrl(targetUrl);
  const flag = meta.line || "云播";
  const name = meta.e || "播放";
  const header = { "User-Agent": UA, "Referer": SITE + "/" };

  // 1) 明确媒体直链：parse:0 直返（CDN 直链多为相对分片，不带 header 让客户端直连 CORS）
  if (isMediaUrl(targetUrl) && targetUrl.indexOf("/videov/embed/") < 0){
    log("info", "play 直链 parse:0 " + targetUrl.slice(0, 100));
    return { urls: [{ name: name, url: targetUrl }], flag: flag, parse: 0 };
  }

  // 2) /videov/embed/ 入口：302 跳 CDN 或 200 直返 m3u8；网关随机 400/502 时重试并重拉详情换哈希
  if (targetUrl && targetUrl.indexOf("/videov/embed/") >= 0){
    try {
      const resolved = await resolveEmbedWithRetry(targetUrl, header, meta);
      if (embedPlayable(resolved)){
        if (isEmbedHostUrl(resolved.url)){
          // embed 200 直返清单：无 ACAO，浏览器直连会被 CORS 拦 → 带 header 由宿主 proxy-play 代取（其分片为绝对地址）
          log("info", "play resolved(embed 清单) parse:0 带 header " + resolved.url.slice(0, 110));
          return { urls: [{ name: name, url: resolved.url }], flag: flag, parse: 0, header: header };
        }
        // 302 跳出的 CDN 清单：多为相对分片（/videos/.../*.jpeg），必须直连（CDN 带 ACAO *），不能包宿主代理
        log("info", "play resolved(CDN) parse:0 无 header " + resolved.url.slice(0, 110));
        return { urls: [{ name: name, url: resolved.url }], flag: flag, parse: 0 };
      }
      log("info", "play redirect unresolved status=" + resolved.statusCode);
    } catch (e) { log("error", "play redirect err " + e); }
  }

  // 3) 非直链或受限直链：尝试 SDK 嗅探
  if (targetUrl && typeof OmniBox.sniffVideo === "function"){
    try {
      log("info", "play sniff start " + targetUrl.slice(0, 100));
      const sniffed = await OmniBox.sniffVideo(targetUrl, header);
      const su = sniffed && (sniffed.url || (typeof sniffed === "string" ? sniffed : ""));
      // 嗅探把 embed 原地址原样返回时视为未命中（播放器拿它仍会 502/400 转圈）
      if (su && String(su).indexOf("/videov/embed/") >= 0){
        log("info", "play sniff returned embed itself, ignore");
      } else if (su && isMediaUrl(su)){
        log("info", "play sniff hit parse:0 " + String(su).slice(0, 100));
        return { urls: [{ name: name, url: String(su) }], flag: flag, parse: 0 };
      }
      log("info", "play sniff no media, fallback parse:1");
    } catch (e) { log("error", "play sniff err " + e + " -> fallback parse:1"); }
  }

  // 4) 兜底：交宿主/客户端嗅探该 m3u8 地址
  log("info", "play fallback parse:1 " + targetUrl.slice(0, 100));
  return { urls: [{ name: name, url: targetUrl }], flag: flag, parse: 1, header: header };
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
