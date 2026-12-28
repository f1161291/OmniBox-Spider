/**
 * @name 阿福影视
 * @version 1.1.2
 * @description OmniBox Spider for afuys.com（自动优选线路：默认精简为「自动优选 + 备选」两条线路，播放时并发解析实测各线 m3u8 可用性跳最快者；AFUYS_AUTO_LINE=0 恢复全部原始线路）
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/解析/阿福影视.js

const OmniBox = (function(){try{return require('omnibox_sdk');}catch(_){return {log(l,m){try{process.stderr.write(`[${l}] ${m}\n`);}catch(__){}}};}})();
const runner = (function(){try{return require('spider_runner');}catch(_){return {run(){}};}})();

const SITE = "https://www.afuys.com";
const https = require("https");
const http = require("http");

function log(level,msg){OmniBox.log(level,`[afuys][${level}] ${msg}`);}

async function fetchHtml(url){
  log("info","fetch: "+url);
  const res = await OmniBox.request(url,{headers:{"User-Agent":"Mozilla/5.0","Referer":SITE}});
  return res.body || "";
}

function extractPlayerData(html){
  const idx=html.indexOf("player_data=");
  if(idx<0) return null;
  const start=html.indexOf("{",idx);
  if(start<0) return null;
  let depth=0,end=-1;
  for(let i=start;i<html.length;i++){
    const c=html[i];
    if(c==="{") depth++;
    else if(c==="}"){depth--;if(depth===0){end=i;break;}}
  }
  if(end<0) return null;
  return html.slice(start,end+1);
}

function parseCards(html){
  const cards=[];
  const re=/<a[^>]+href="\/html\/(\d+)\.html"[^>]*title="([^"]+)"[^>]*data-original="([^"]+)"/g;
  let m;
  while((m=re.exec(html))){
    cards.push({vod_id:m[1],vod_name:m[2],vod_pic:m[3],vod_remarks:""});
  }
  if(cards.length===0){
    const re2=/<a[^>]+href="\/html\/(\d+)\.html"[^>]*>[\s\S]*?<img[^>]+data-original="([^"]+)"[^>]*alt="([^"]*)"/g;
    while((m=re2.exec(html))) cards.push({vod_id:m[1],vod_name:m[3]||"未知",vod_pic:m[2],vod_remarks:""});
  }
  if(cards.length===0){
    const re3=/<a[^>]+href="\/html\/(\d+)\.html"[^>]*>([^<]+)<\/a>/g;
    while((m=re3.exec(html))) cards.push({vod_id:m[1],vod_name:m[2].trim(),vod_pic:"",vod_remarks:""});
  }
  return cards;
}

async function home(params,context){
  log("info","home params="+JSON.stringify(params||{}));
  const html=await fetchHtml(SITE+"/");
  const cards=parseCards(html);
  log("info","home cards="+cards.length);
  const classes=[
    {type_id:"1",type_name:"电影"},
    {type_id:"2",type_name:"电视剧"},
    {type_id:"3",type_name:"动漫"},
    {type_id:"4",type_name:"综艺"}
  ];
  return {class:classes,list:cards};
}

async function category(params,context){
  const tid=params.categoryId||params.tid||"1";
  const pg=params.page||1;
  let url=SITE+"/sort/"+tid+".html";
  if(pg>1) url=SITE+"/sort/"+tid+"-"+pg+".html";
  const html=await fetchHtml(url);
  const cards=parseCards(html);
  log("info","category cards="+cards.length);
  return {page:pg,pagecount:9999,total:cards.length*9999,list:cards};
}


/* ================= 自动优选线路 ================= */
function isAutoLineOn() {
  const s = process.env.AFUYS_AUTO_LINE;
  const v = (s !== undefined && String(s).trim() !== '') ? String(s).trim() : String(process.env.AUTO_LINE || '1').trim();
  return ['0', 'false', 'off', 'no'].indexOf(v.toLowerCase()) < 0;
}
// 开关优先级：AFUYS_AUTO_LINE > 全局通用 AUTO_LINE > 默认 1
const AUTO_RACE_TIMEOUT = Number(process.env.AFUYS_RACE_TIMEOUT || 9000) || 9000;
const afuBestMem = new Map();

function probeAfuM3u8(url, timeoutMs, redCount) {
  const red = redCount || 0;
  return new Promise((resolve) => {
    try {
      if (!/^https?:\/\//i.test(String(url || ''))) return resolve(null);
      const U = new URL(url);
      const mod = U.protocol === 'http:' ? http : https;
      let settled = false;
      const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
      const req = mod.request(U, {
        method: 'GET', timeout: timeoutMs || 5000, rejectUnauthorized: false,
        headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': '*/*' }
      }, (res) => {
        const st = res.statusCode || 0;
        if (st >= 300 && st < 400 && res.headers.location && red < 5) {
          res.resume();
          return probeAfuM3u8(new URL(res.headers.location, url).toString(), timeoutMs, red + 1).then(finish, () => finish(null));
        }
        const chunks = []; let size = 0;
        res.on('data', (c) => { if (size < 262144) chunks.push(c); size += c.length; if (size >= 262144) res.destroy(); });
        const check = () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (st === 200 && body.indexOf('#EXTM3U') >= 0) finish({ url: url, acao: String(res.headers['access-control-allow-origin'] || '') });
          else finish(null);
        };
        res.on('end', check); res.on('close', check); res.on('error', () => finish(null));
      });
      req.on('timeout', () => { req.destroy(); finish(null); });
      req.on('error', () => finish(null));
      req.end();
    } catch (_) { resolve(null); }
  });
}

function parseAfuLines(html, id) {
  const linesMap = {};
  const re = /\/yun\/(\d+)-(\d+)-(\d+)\.html/g;
  let m;
  while ((m = re.exec(html))) {
    if (!linesMap[m[2]]) linesMap[m[2]] = new Set();
    linesMap[m[2]].add(Number(m[3]));
  }
  const out = [];
  for (const line of Object.keys(linesMap).sort((a, b) => Number(a) - Number(b))) {
    const eps = [...linesMap[line]].sort((a, b) => a - b);
    out.push({ line: String(line), name: "线路" + line, episodes: eps.map(e => ({ name: "第" + e + "集", ep: e, playId: id + "-" + line + "-" + e })) });
  }
  if (!out.length) out.push({ line: "1", name: "默认", episodes: [{ name: "播放", ep: 1, playId: id + "-1-1" }] });
  return out;
}

function compactAfuLines(id, lines) {
  const sources = lines.map(l => ({ name: l.name, episodes: l.episodes.map(e => ({ name: e.name, playId: e.playId })) }));
  if (!isAutoLineOn() || lines.length <= 1) return sources;
  const pool = lines.filter(l => l.episodes.length > 0);
  if (pool.length <= 1) return sources;
  const refLine = pool[0];
  const mem = afuBestMem.get(String(id));
  const remembered = mem && Date.now() - mem.at < 30 * 60 * 1000 ? mem.line : '';
  const backupLine = pool.find(l => l.line === remembered) || pool[0];
  const keepBackup = String(process.env.AFUYS_KEEP_BACKUP || '1').trim() !== '0';
  const autoEps = refLine.episodes.map((ep) => {
    const fb = backupLine.episodes.find(e => e.ep === ep.ep) || backupLine.episodes[0];
    return { name: ep.name, playId: 'afu|' + id + '|' + ep.ep + '|' + encodeURIComponent(fb.playId) };
  });
  const out = [{ name: '自动优选', episodes: autoEps }];
  if (keepBackup) out.push({ name: backupLine.name, episodes: backupLine.episodes });
  return out;
}

async function resolveAfuCandidateUrl(id, line, ep) {
  const url = SITE + "/yun/" + id + "-" + line + "-" + ep + ".html";
  const html = await fetchHtml(url);
  const pdStr = extractPlayerData(html);
  if (pdStr) {
    try {
      const j = JSON.parse(pdStr);
      if (j && j.url) return { url: String(j.url).replace(/\\\//g, "/"), from: j.from || ("线路" + line) };
    } catch (_) {}
  }
  const m = html.match(/"url"\s*:\s*"([^"]+\.m3u8[^"]*)"/);
  if (m) return { url: m[1].replace(/\\\//g, "/"), from: "线路" + line };
  return null;
}

async function pickAfuBestLine(meta) {
  const id = String(meta.id || ''), n = Number(meta.n) || 1;
  const html = await fetchHtml(SITE + "/html/" + id + ".html");
  const lines = parseAfuLines(html, id).filter(l => l.episodes.length > 0);
  if (!lines.length) return null;
  const mem = afuBestMem.get(String(id));
  const remembered = mem && Date.now() - mem.at < 30 * 60 * 1000 ? mem.line : '';
  const ordered = lines.slice().sort((a, b) => (a.line === remembered ? 0 : 1) - (b.line === remembered ? 0 : 1));
  log("info", "自动优选竞速 id=" + id + " ep=" + n + " 候选=" + ordered.map(l => l.name).join("/"));

  return await new Promise((resolve) => {
    let idx = 0, active = 0, done = false;
    const timer = setTimeout(() => { done = true; resolve(null); }, AUTO_RACE_TIMEOUT);
    const finish = (val) => { if (done) return; done = true; clearTimeout(timer); resolve(val); };
    const pump = () => {
      if (done) return;
      if (idx >= ordered.length && active === 0) { finish(null); return; }
      while (!done && active < 8 && idx < ordered.length) {
        const lineObj = ordered[idx++];
        const epObj = lineObj.episodes.find(e => e.ep === n) || lineObj.episodes[n - 1];
        if (!epObj) continue;
        active++;
        resolveAfuCandidateUrl(id, lineObj.line, epObj.ep)
          .then((r) => {
            if (!r || !/m3u8/i.test(r.url)) { active--; pump(); return null; }
            return probeAfuM3u8(r.url, 5000, 0).then((chk) => ({ r, chk }));
          })
          .then((pair) => {
            active--;
            if (done || !pair) return;
            if (pair.chk) {
              afuBestMem.set(String(id), { line: lineObj.line, at: Date.now() });
              log("info", "自动优选命中 " + lineObj.name + " " + pair.chk.url.slice(0, 100));
              finish({ label: lineObj.name, url: pair.chk.url, acao: pair.chk.acao });
            } else pump();
          })
          .catch(() => { active--; pump(); });
      }
    };
    pump();
  });
}

async function detail(params,context){
  const id=params.videoId||params.id;
  log("info","detail id="+id);
  const html=await fetchHtml(SITE+"/html/"+id+".html");
  const titleM=html.match(/<title>《([^》]+)》/)||html.match(/<h1[^>]*>([^<]+)<\/h1>/);
  const title=titleM?titleM[1].trim():"未知";
  const picM=html.match(/data-original="([^"]+)"/);
  const pic=picM?picM[1]:"";
  const actorM=html.match(/演员：<\/span>([^<]+)/)||html.match(/"vod_actor":"([^"]+)"/);
  const actor=actorM?actorM[1].trim():"";
  const descM=html.match(/剧情介绍：<\/span>([^<]+)/)||html.match(/"description":"([^"]+)"/);
  const desc=descM?descM[1].trim():"";
  // lines: /yun/{id}-{line}-{ep}.html
  const vod_play_sources = compactAfuLines(id, parseAfuLines(html, id));
  log("info","detail lines="+vod_play_sources.length+" names="+vod_play_sources.map(s=>s.name).join("|"));
  const vod = {vod_id:id,vod_name:title,vod_pic:pic,vod_actor:actor,vod_content:desc,vod_play_sources};
  if (vod_play_sources.length) {
    vod.vod_play_from = vod_play_sources.map(s=>s.name).join('$$$');
    vod.vod_play_url = vod_play_sources.map(s=>s.episodes.map(e=>e.name+'$'+e.playId).join('#')).join('$$$');
  }
  return {list:[vod]};
}

async function search(params,context){
  const wd=params.keyword||params.wd||"";
  const pg=params.page||1;
  const url=SITE+"/sou/"+encodeURIComponent(wd)+"-------------.html";
  const html=await fetchHtml(url);
  const cards=parseCards(html);
  log("info","search cards="+cards.length);
  return {list:cards,page:pg,pagecount:9999,total:cards.length*9999};
}

async function play(params,context){
  let playId=params.playId||params.id;
  log("info","play playId="+playId);
  if (typeof playId === 'string' && playId.indexOf('afu|') === 0) {
    const parts = playId.split('|');
    const id = parts[1], n = Number(parts[2]) || 1;
    const fb = parts[3] ? decodeURIComponent(parts[3]) : (id + '-1-' + n);
    try {
      const win = await pickAfuBestLine({ id, n });
      if (win && win.url) {
        const directHeader = (win.acao && win.acao !== '*') ? { 'Referer': SITE + '/', 'User-Agent': 'Mozilla/5.0' } : {};
        return {urls:[{name:win.label,url:win.url}],flag:win.label,header:directHeader,parse:0};
      }
    } catch (e) { log('info', '自动优选异常: ' + e.message); }
    playId = fb; // 竞速超时/无可用直链时回退备选原 playId 走原链路
  }
  const parts=String(playId).split("-");
  const id=parts[0];
  const line=parts[1]||"1";
  const ep=parts[2]||"1";
  const url=SITE+"/yun/"+id+"-"+line+"-"+ep+".html";
  const html=await fetchHtml(url);
  // extract url from player_data JSON
  const pdStr=extractPlayerData(html);
  if(pdStr){
    try{
      const j=JSON.parse(pdStr);
      if(j && j.url){
        const playUrl=String(j.url).replace(/\\\//g,"/");
        return {urls:[{name:j.from||"播放",url:playUrl}],flag:j.from||"线路"+line,header:{"Referer":SITE,"User-Agent":"Mozilla/5.0"},parse:0};
      }
    }catch(e){/* ignore */}
  }
  const m=html.match(/"url"\s*:\s*"([^"]+\.m3u8[^"]*)"/);
  if(m){
    let playUrl=m[1].replace(/\\\//g,"/");
    return {urls:[{name:"播放",url:playUrl}],flag:"线路"+line,header:{"Referer":SITE,"User-Agent":"Mozilla/5.0"},parse:0};
  }
  return {urls:[{name:"播放",url}],flag:"线路"+line,header:{"Referer":SITE,"User-Agent":"Mozilla/5.0"},parse:1};
}

module.exports={home,category,detail,search,play};
runner.run(module.exports);
