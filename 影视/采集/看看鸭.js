/**
 * @name 看看鸭
 * @version 1.0.0
 * @description OmniBox Spider for kankanya.me（看看鸭，MACCMS v10 + 宝塔 WAF）；内置 WAF 人机验证自动绕过（encrypt() 三重字符混淆 + POST /robot.php + PHPSESSID 会话维持），home/category/search 解析海报卡片与卡片列表双模板，detail 按 panel 拆多线路多集，play 走 player_aaaa -> /kkyplayer/api.php?vid= -> Decode2 解密拿真实 m3u8 直链
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/看看鸭.js

/**
 * 实站事实（2026-12-09 实测，改代码前先读这段）
 * 1) 站点 MACCMS v10（nginx+PHP）+ 宝塔 WAF。首次请求任意页返回 4565B 验证页：
 *      <title>人机验证</title>、"防火墙正在检查您的访问"、PHPSESSID 通过 Set-Cookie 下发。
 *    验证页 JS：
 *      staticchars = "PXhw7UT1B0a9kQDKZsjIASmOezxYG4CHo5Jyfg2b8FLpEvRr3WtVnlqMidu6cN"
 *      encrypt(s)  : 每个字符 c -> n=staticchars.indexOf(c)，code = n<0 ? c : staticchars[(n+3)%62]，
 *                    再拼 staticchars[rand62] + code + staticchars[rand62]，最后 btoa(二进制串)。
 *      value = encrypt(window.location.href)
 *      token = encrypt(动态 token)   // 验证页 var token = encrypt("MTc5NjgwNDU3Ng==")，动态变化
 *      POST /robot.php  body: value=<enc>&token=<enc>  (application/x-www-form-urlencoded, Referer=当前页, 同一 PHPSESSID)
 *    之后用同会话 GET 目标页即为真实页。fetch() 封装自动做这两步（最多 2 轮）。
 * 2) 路由：
 *      首页    /
 *      分类    /type/{dianying|juji|zongyi|dongman}.html         (42 卡)
 *      分类翻页 /show/{type}-----------{page}.html                (11 个横线 + 页码, 40 卡/页; page=1 用 /type/)
 *      搜索    /search/{urlencode(kw)}-------------.html          (13 个横线; 12 卡/页)
 *      搜索翻页 /search/{urlencode(kw)}-------------{page}.html    (13 个横线 + 页码)
 *      详情    /detail/{id}.html
 *      播放    /play/{id}-{sid}-{nid}.html
 * 3) 卡片双模板：
 *      海报(首页/分类): <a href="/detail/X.html" title="标题" class="module-poster-item module-item">
 *                        <div class="module-item-note">更新至X集</div>
 *                        <img data-original="图片URL" ...>
 *      卡片(搜索):     <div class="module-card-item module-item">
 *                        <a href="/detail/X.html" class="module-card-item-poster"><img data-original="..." alt="标题">
 *                        <div class="module-card-item-title"><a ...><strong>标题</strong>
 * 4) 详情 /detail/X.html：
 *      <h1>标题</h1>；首个 data-original 是大图；简介在 .module-info-introduction-content > p；
 *      播放源 tab： class="module-tab-item tab-item" data-dropdown-value="地址8"><span>地址8</span><small>4</small>
 *      剧集 panel： id="panel1" > ... > <a class="module-play-list-link" href="/play/X-1-1.html" title="...第01集"><span>第01集</span>
 *      panel N 对应 tab N。
 * 5) 播放链路（核心）：
 *      /play/X-1-1.html 里  var player_aaaa={...};   // 必须用括号配平提取，正则 \\{.*?\\} 会被嵌套对象截断
 *        字段 flag="play", encrypt=0, from="rh", url="<224字符base64串>", vod_data, vod_name, id, sid, nid
 *        encrypt==1: unescape(url); ==2: unescape(base64decode(url))；本站实测 0。
 *      playerconfig.js: player_list["rh"].ps="1", parse="/kkyplayer/index.php?vid=" -> iframe src=parse+player_aaaa.url
 *      POST /kkyplayer/api.php  body: vid=<encodeURIComponent(player_aaaa.url)>  Referer=/kkyplayer/index.php
 *        -> {"code":200,"data":{"url":"<加密串>"}}
 *      Decode2.decode(加密串): atob -> 遍历 i=1,4,7... 取中间字符 c，idx=SC.indexOf(c)，
 *        out += idx==-1 ? c : SC[(idx+59)%62]   // 59=0x3b, 62=0x3e；已用 VM 逐字节比对确认
 *        -> 真实 m3u8 直链（例 https://yun2.jiexicn.top/api/banyun/xxx.m3u8?<签名>）
 * 6) 图片域 img.doubanic.com 无强防盗链，直链可用；m3u8 带签名 query，播放缓存 TTL 短。
 *
 * 【环境变量】KANKANYA_HOST 站点基址（默认 https://www.kankanya.me），KANKANYA_UA 自定义 UA。
 * 【stdout 纪律】宿主通过 stdout 读 handler JSON，脚本只向 stderr 打日志。
 */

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
          res.on('end', function(){ resolve({ statusCode: res.statusCode, headers: res.headers || {}, body: Buffer.concat(chunks).toString('utf8') }); });
        });
        req.on('error', reject);
        if (options.body) req.write(options.body);
        req.end();
      } catch (e) { reject(e); }
    });
  }
  return {
    log: function(level, msg){},
    request: request,
    sniffVideo: async function(){ return {}; }
  };
})();

const runner = (function(){
  if (__localDebug.runner) return __localDebug.runner;
  return {
    run: function(handlers){
      if (!__localDebug.debug || require.main !== module) return;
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
            process.stderr.write('[local-debug] invalid json: ' + e.message + '\n'); return;
          }
        }
        const method = payload.method || 'home';
        const fn = handlers && handlers[method];
        if (typeof fn !== 'function'){ process.stderr.write('[local-debug] unknown method: ' + method + '\n'); return; }
        try {
          const result = await fn(payload.params || {}, payload.context || {});
          process.stdout.write(JSON.stringify(result) + '\n');
        } catch (e) { process.stderr.write('[local-debug] ' + method + ' error: ' + (e && e.stack || e) + '\n'); }
      })();
    }
  };
})();

const SITE = String(process.env.KANKANYA_HOST || 'https://www.kankanya.me').replace(/\/+$/, '');
const UA = String(process.env.KANKANYA_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
const SC = 'PXhw7UT1B0a9kQDKZsjIASmOezxYG4CHo5Jyfg2b8FLpEvRr3WtVnlqMidu6cN';

const CATS = [
  { type_id: 'dianying', type_name: '电影' },
  { type_id: 'juji',     type_name: '剧集' },
  { type_id: 'zongyi',   type_name: '综艺' },
  { type_id: 'dongman',  type_name: '动漫' },
];

let COOKIE = '';

function log(level, msg){
  const line = '[看看鸭][' + level + '] ' + msg;
  try { process.stderr.write(line + '\n'); } catch (_) {}
  try { Promise.resolve(OmniBox.log(level, line)).catch(function(){}); } catch (_) {}
}

function absUrl(u){
  if (!u) return '';
  const s = String(u).trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (s.charAt(0) === '//') return 'https:' + s;
  if (s.charAt(0) === '/') return SITE + s;
  try { return new URL(s, SITE + '/').href; } catch (_) { return SITE + '/' + s.replace(/^\/+/, ''); }
}

function stripTags(s){ return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim(); }

// ---------- WAF ----------
function wafEncrypt(str){
  let e = '';
  const s = String(str == null ? '' : str);
  for (let i = 0; i < s.length; i++){
    const n = SC.indexOf(s.charAt(i));
    const c = n < 0 ? s.charAt(i) : SC.charAt((n + 3) % 62);
    e += SC.charAt(Math.floor(Math.random() * 62)) + c + SC.charAt(Math.floor(Math.random() * 62));
  }
  return Buffer.from(e, 'binary').toString('base64');
}

function decode2(enc){
  let s;
  try { s = Buffer.from(String(enc || ''), 'base64').toString('binary'); } catch (_) { return ''; }
  let out = '';
  for (let i = 1; i < s.length; i += 3){
    const idx = SC.indexOf(s.charAt(i));
    out += idx < 0 ? s.charAt(i) : SC.charAt((idx + 59) % 62);
  }
  return out;
}

async function requestRaw(url, options){
  options = options || {};
  const headers = Object.assign({}, options.headers || {});
  headers['User-Agent'] = headers['User-Agent'] || UA;
  if (COOKIE) headers['Cookie'] = COOKIE;
  const res = await OmniBox.request(url, { method: options.method || 'GET', headers: headers, body: options.body });
  const hs = (res && res.headers) || {};
  let sc = hs['set-cookie'] || hs['Set-Cookie'] || '';
  if (Array.isArray(sc)) sc = sc.join('; ');
  if (sc){
    const m = String(sc).match(/PHPSESSID=([^;\s]+)/i);
    if (m) COOKIE = 'PHPSESSID=' + m[1];
  }
  return res;
}

async function fetch(url, options){
  options = options || {};
  let res = await requestRaw(url, options);
  let body = String((res && res.body) || '');
  for (let round = 0; round < 2 && /人机验证/.test(body); round++){
    const tm = body.match(/var\s+token\s*=\s*encrypt\("([^"]*)"\)/);
    if (!tm){ log('warn', 'waf page but no token found'); break; }
    const postBody = 'value=' + encodeURIComponent(wafEncrypt(url)) + '&token=' + encodeURIComponent(wafEncrypt(tm[1]));
    try {
      await requestRaw(SITE + '/robot.php', {
        method: 'POST', body: postBody,
        headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': url }, options.headers || {})
      });
    } catch (e){ log('error', 'waf robot.php err ' + e); break; }
    res = await requestRaw(url, options);
    body = String((res && res.body) || '');
    log('info', 'waf solved round=' + (round + 1) + ' len=' + body.length);
  }
  return { statusCode: Number(res && res.statusCode) || 0, headers: (res && res.headers) || {}, body: body };
}

// ---------- 卡片解析 ----------
function parseCards(html){
  const out = [];
  const seen = Object.create(null);
  function add(id, title, pic, note){
    if (!id || seen[id]) return;
    seen[id] = 1;
    out.push({ vod_id: id, vod_name: stripTags(title) || '未知', vod_pic: absUrl(pic || ''), vod_remarks: stripTags(note || '') });
  }
  // 海报模板
  const re1 = /<a\s+href="\/detail\/([^"]+)"[^>]*class="module-poster-item[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re1.exec(html))){
    const inner = m[2];
    const img = inner.match(/data-original="([^"]+)"/) || inner.match(/src="([^"]+)"/);
    const note = inner.match(/module-item-note"[^>]*>([^<]*)</);
    const title = (m[0].match(/title="([^"]*)"/) || [])[1] || (inner.match(/module-poster-item-title"[^>]*>([^<]*)</) || [])[1] || '';
    add(m[1], title, img ? img[1] : '', note ? note[1] : '');
  }
  // 卡片模板
  const parts = String(html).split(/<div class="module-card-item module-item">/);
  for (let i = 1; i < parts.length; i++){
    const seg = parts[i].slice(0, 4000);
    const idm = seg.match(/href="\/detail\/([^"]+)"/);
    if (!idm) continue;
    const img = seg.match(/data-original="([^"]+)"/) || seg.match(/src="([^"]+)"/);
    const note = seg.match(/module-item-note"[^>]*>([^<]*)</);
    const tm = seg.match(/<strong>([^<]*)<\/strong>/) || seg.match(/alt="([^"]*)"/);
    add(idm[1], tm ? tm[1] : '', img ? img[1] : '', note ? note[1] : '');
  }
  return out;
}

function parsePageInfo(html, fallback){
  // 只解析 <div id="page"> 分页容器，避免把筛选区的年份（2010~2026）误当页数
  const pi = String(html).indexOf('<div id="page">');
  if (pi < 0) return { page: fallback, pagecount: fallback, total: 0 };
  const end = String(html).indexOf('</div>', pi);
  const seg = String(html).slice(pi, end > pi ? end : pi + 4000);
  const page = Number((seg.match(/page-current[^>]*>(\d+)</) || [])[1]) || fallback;
  const nums = [];
  const re = /page-number[^>]*>(\d+)</g;
  let m;
  while ((m = re.exec(seg))) nums.push(Number(m[1]));
  const tail = seg.match(/title="尾页"[^>]*href="[^"]*?(\d+)---[^"]*"|href="[^"]*?(\d+)---[^"]*"[^>]*title="尾页"/);
  const last = tail ? Number(tail[1] || tail[2]) : 0;
  const pagecount = last || (nums.length ? Math.max.apply(null, nums) : fallback);
  return { page: page, pagecount: Math.max(1, pagecount), total: 0 };
}

// ---------- handlers ----------
async function home(params, context){
  try {
    const html = (await fetch(SITE + '/')).body;
    return { class: CATS, filters: {}, list: parseCards(html) };
  } catch (e){ log('error', 'home err ' + e); return { class: CATS, filters: {}, list: [] }; }
}

async function category(params, context){
  const typeId = String(params.categoryId || params.type_id || params.type || params.id || 'dianying').trim();
  const page = Math.max(1, Number(params.page) || 1);
  try {
    // 统一走站点原生分页路由：/show/{type}--------{page}---2.html（8横线+页码+3横线+2.html）
    // 注意 /show/{type}-----------{year}.html（11横线）是年份筛选，不是分页！
    const url = SITE + '/show/' + typeId + '--------' + page + '---2.html';
    const html = (await fetch(url)).body;
    const pi = parsePageInfo(html, page);
    return { page: page, pagecount: pi.pagecount, total: pi.total, list: parseCards(html) };
  } catch (e){ log('error', 'category err ' + e); return { page: page, pagecount: 0, total: 0, list: [] }; }
}

async function search(params, context){
  const kw = String(params.keyword || params.wd || params.key || params.search || '').trim();
  const page = Math.max(1, Number(params.page) || 1);
  if (!kw) return { page: page, pagecount: 0, total: 0, list: [] };
  try {
    const url = SITE + '/search/' + encodeURIComponent(kw) + '-------------' + (page > 1 ? page : '') + '.html'; // 13 横线
    const html = (await fetch(url)).body;
    const pi = parsePageInfo(html, page);
    const list = parseCards(html);
    return { page: page, pagecount: pi.pagecount, total: pi.total || list.length, list: list };
  } catch (e){ log('error', 'search err ' + e); return { page: page, pagecount: 0, total: 0, list: [] }; }
}

function extractBalancedObject(html, marker){
  const i = html.indexOf(marker);
  if (i < 0) return null;
  const j = html.indexOf('{', i);
  if (j < 0) return null;
  let depth = 0, instr = false, esc = false;
  for (let k = j; k < html.length; k++){
    const c = html.charAt(k);
    if (instr){
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') instr = false;
      continue;
    }
    if (c === '"') instr = true;
    else if (c === '{') depth++;
    else if (c === '}'){
      depth--;
      if (depth === 0){ try { return JSON.parse(html.slice(j, k + 1)); } catch (_) { return null; } }
    }
  }
  return null;
}

async function detail(params, context){
  const id = String(params.videoId || params.id || params.url || '').trim();
  if (!id) return { list: [] };
  try {
    const url = /^https?:\/\//i.test(id) ? id : SITE + '/detail/' + id.replace(/^\/+/, '').replace(/\.html$/, '') + '.html';
    const html = (await fetch(url)).body;
    const title = stripTags(((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1]) || '') || '未知';
    const pic = absUrl(((html.match(/data-original="([^"]+)"/) || [])[1]) || '');
    const intro = stripTags(((html.match(/module-info-introduction-content"[^>]*>\s*<p>([\s\S]*?)<\/p>/) || [])[1]) || '');
    const year = ((html.match(/module-info-item-content"[^>]*>\s*(\d{4})\s*<span/) || [])[1]) || '';

    const lines = [];
    const tabRe = /data-dropdown-value="([^"]+)"[^>]*>\s*<span>([^<]*)</g;
    let tm;
    while ((tm = tabRe.exec(html))) lines.push(stripTags(tm[2]) || stripTags(tm[1]) || '线路');
    const sources = [];
    const panelParts = String(html).split(/id="panel\d+"/);
    for (let p = 1; p < panelParts.length; p++){
      const seg = panelParts[p].slice(0, 20000);
      const episodes = [];
      const epRe = /class="module-play-list-link"\s+href="([^"]+)"[^>]*>\s*<span>([^<]*)<\/span>/g;
      let em;
      while ((em = epRe.exec(seg))){
        episodes.push({ name: stripTags(em[2]) || ('第' + (episodes.length + 1) + '集'), playId: absUrl(em[1]) });
      }
      if (episodes.length){
        const lineName = lines[p - 1] || ('线路' + p);
        sources.push({ name: lineName, episodes: episodes });
      }
    }

    const vod = {
      vod_id: id,
      vod_name: title,
      vod_pic: pic,
      vod_year: year,
      vod_content: intro,
      vod_play_from: sources.map(function(s){ return s.name; }).join('$$$'),
      vod_play_url: sources.map(function(s){ return s.episodes.map(function(e){ return e.name + '$' + e.playId; }).join('#'); }).join('$$$'),
      vod_play_sources: sources
    };
    log('info', 'detail ' + title + ' lines=' + sources.length + ' eps=' + sources.reduce(function(a, s){ return a + s.episodes.length; }, 0));
    return { list: [vod] };
  } catch (e){ log('error', 'detail err ' + e); return { list: [] }; }
}

async function play(params, context){
  const raw = String(params.playId || params.url || params.id || '').trim();
  if (!raw) return { urls: [], parse: 1 };
  const playUrl = absUrl(raw);
  const name = String(params.name || params.episode || '播放');
  const header = { 'User-Agent': UA, 'Referer': SITE + '/' };
  try {
    const html = (await fetch(playUrl)).body;
    const pa = extractBalancedObject(html, 'var player_aaaa=');
    if (!pa || !pa.url){ log('warn', 'play no player_aaaa'); return { urls: [{ name: name, url: playUrl }], flag: '默认', parse: 1, header: header }; }
    let vid = String(pa.url);
    const enc = Number(pa.encrypt) || 0;
    if (enc === 1){ try { vid = decodeURIComponent(vid); } catch (_) {} }
    else if (enc === 2){ try { vid = decodeURIComponent(Buffer.from(vid, 'base64').toString('binary')); } catch (_) {} }

    // 关键：必须先 GET kkyplayer/index.php?vid= 建立会话上下文，否则 api.php 返回另一种加密串，Decode2 解出乱码。
    // 实测该握手偶发失效（约 1/3 概率解出乱码），带重试最多 3 次即可稳定拿到真实 m3u8。
    const kpUrl = SITE + '/kkyplayer/index.php?vid=' + encodeURIComponent(vid);
    const apiUrl = SITE + '/kkyplayer/api.php';
    let real = '';
    for (let attempt = 0; attempt < 6; attempt++){
      await fetch(kpUrl, { headers: { 'Referer': playUrl } });
      const apiRes = await fetch(apiUrl, {
        method: 'POST',
        body: 'vid=' + encodeURIComponent(vid),
        headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': kpUrl }, {})
      });
      try {
        const j = JSON.parse(apiRes.body);
        if (Number(j.code) === 200 && j.data && j.data.url) real = decode2(j.data.url);
      } catch (e){ log('warn', 'play api parse err ' + e); }
      if (/^https?:\/\//i.test(real) && /m3u8|mp4/i.test(real)) break;
      log('warn', 'play decode attempt ' + (attempt + 1) + ' not media: ' + String(real).slice(0, 50));
      real = '';
    }
    if (/^https?:\/\//i.test(real) && /m3u8|mp4/i.test(real)){
      log('info', 'play ok -> ' + real.slice(0, 110));
      return { urls: [{ name: name, url: real }], flag: (pa.from || '默认'), parse: 0, header: header };
    }
    log('warn', 'play decode gave up');
  } catch (e){ log('error', 'play err ' + e); }
  return { urls: [{ name: name, url: playUrl }], flag: '默认', parse: 1, header: header };
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
