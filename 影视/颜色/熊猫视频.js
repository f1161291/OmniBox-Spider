// @name 熊猫视频
// @version 1.0.0
// @author omnibox-spider
// @description 熊猫视频（xm66.tv → 多层 base64 跳转 → xiongmao17.com 熊猫成人网，站群入口域名常换）：全站数据来自固定 JSON 中继 API spiderscloudcn2.51111666.com（forward/getDataInit），POST JSON command。WEB_GET_ALL=首页聚合(25 板块)、WEB_GET_INFO=分类/搜索分页、WEB_GET_INFO_DETAIL=详情 + vod_url；线路前缀取自 getDataInit 的 macVodLinkMap[server_id]，拼接 LINK_N + vod_url 得 AES-128 m3u8 直链，parse=0 直出。过滤赌博/广告板块，只保留传媒/视频/电影(mid=1)。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/熊猫视频.js
// @dependencies -
//
// 环境变量（全部可选）：
//   PANDA_HOST         入口站根，默认 https://xm66.tv（仅日志/兜底用，实际取数走 API）
//   PANDA_API          数据中继 API 根，默认 https://spiderscloudcn2.51111666.com
//   PANDA_SEARCH_MID   搜索内容域，默认 1（视频），图片/小说为 2
//   PANDA_TIMEOUT      单请求超时毫秒，默认 25000
//   PANDA_DEBUG        1 打印详细日志
//
// 站点事实（2026-12-18 实抓）：
//   - xm66.tv → base64 跳 tumwf.tumwf.com/xmjc999.html → base64 跳 www.xiongmao17.com/（进入页）→ home.html。
//     站群域名池 www.xm33xm.com / www.88xff.com（common45.js moreUrl），入口域名频繁更换，故不依赖入口域名取数。
//   - API: POST https://spiderscloudcn2.51111666.com/forward  Content-Type: application/json
//       {command:"WEB_GET_ALL", languageType:"CN", content:""} → data.resultList[25] 板块，每个 t_type=M_VOIDE 的板块含 t_list[10]
//       {command:"WEB_GET_INFO", pageNumber, RecordsPage, typeId, typeMid, languageType:"CN", content:""} → 分类分页
//         （data.count 总数 / data.pageAllNumber 总页数 / data.t_Name 板块名 / data.resultList[]）
//       {command:"WEB_GET_INFO_DETAIL", type_Mid, id, languageType:"CN"} → data.result{vod_name,vod_pic,vod_url,vod_server_id,...} + data.resultLoveList[]
//   - getDataInit: POST .../getDataInit {name:"John",age:31,city:"New York"} → data.macVodLinkMap[server_id] = {LINK_1,LINK_2,LINK_3,PIC_LINK_*}
//     线路 N 播放地址 = macVodLinkMap[server_id]["LINK_"+N] + result.vod_url（vod_url 形如 /video/m3u8/202602/10/{hash}/playlist.m3u8）
//   - 搜索: WEB_GET_INFO 传 content=关键词 + type:1；视频 typeMid=1 有效，图片/小说 typeMid=2 返回 art_* 字段。
//   - 分类树: getDataInit data.menu0ListMap[] 大类 → menu2List[] 子类(typeId2/typeMid2/typeName2/href)。
//     只保留 typeMid=1 的传媒/视频/电影；图片(4)/小说(5)与赌博/棋牌/约炮板块(href=123adpda.com)过滤。
//   - 播放地址实测 200 application/vnd.apple.mpegurl（AES-128，key 绝对地址，ts 相对），parse=0 直出。

'use strict';

let OmniBox;
let HAS_SDK = false;
try {
  OmniBox = require('omnibox_sdk');
  HAS_SDK = !!(OmniBox && typeof OmniBox.log === 'function');
} catch (_) {
  OmniBox = {};
}
let runner;
try { runner = require('spider_runner'); } catch (_) { runner = { run() {} }; }

const http = require('http');
const https = require('https');
const zlib = require('zlib');

const PREFIX = '[pandavod]';
const ENV = 'PANDA';
const HOST = String(process.env[`${ENV}_HOST`] || 'https://xm66.tv').replace(/\/+$/, '');
const API = String(process.env[`${ENV}_API`] || 'https://spiderscloudcn2.51111666.com').replace(/\/+$/, '');
const SEARCH_MID = Math.max(1, Math.min(2, Number(process.env[`${ENV}_SEARCH_MID`]) || 1));
const TIMEOUT = Math.max(3000, Number(process.env[`${ENV}_TIMEOUT`]) || 25000);
const DEBUG = String(process.env[`${ENV}_DEBUG`] || '') === '1';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 赌博/广告/图文板块关键词（category class 与首页汇总都过滤）
const BLOCK_WORDS = /赌博|棋牌|开户|提款|注册送|捕鱼|真人|视讯|pg电子|葡京|小姐|上门|约炮|外围|学妹|酒店海选|旅行伴游|发牌|娱乐|电子|粉色|白虎|无毛|波霸|巨乳长腿|女仆|赌场|彩金|牛牛|德州|万人对战/i;

function log(level, message) {
  const line = `${PREFIX}[${level}] ${message}`;
  if (level === 'debug' && !DEBUG) return;
  if (HAS_SDK && typeof OmniBox.log === 'function') {
    try {
      const p = OmniBox.log(level === 'debug' ? 'info' : level, line);
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return;
    } catch (_) {}
  }
  try { process.stderr.write(`${line}\n`); } catch (_) {}
}

/* ---------------- HTTP：原生 https POST JSON（零依赖，自动解压，兼容宿主 res.body/data） ---------------- */
function postJson(url, payload, redirectLeft) {
  const left = typeof redirectLeft === 'number' ? redirectLeft : 3;
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error(`bad url ${url}`)); }
    const mod = u.protocol === 'https:' ? https : http;
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const opts = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length,
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'Origin': HOST,
        'Referer': HOST + '/',
      },
      timeout: TIMEOUT,
    };
    const req = mod.request(u, opts, (res) => {
      const status = Number(res.statusCode) || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (left <= 0) return reject(new Error(`redirect loop ${url}`));
        let next = res.headers.location;
        if (/^\//.test(next)) next = u.origin + next;
        return postJson(next, payload, left - 1).then(resolve, reject);
      }
      const chunks = [];
      let stream = res;
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      try {
        if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      } catch (_) { stream = res; }
      stream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      stream.on('end', () => {
        let text;
        try { text = Buffer.concat(chunks).toString('utf8'); } catch (e) { return reject(e); }
        resolve({ status, body: text });
      });
      stream.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(`timeout ${TIMEOUT}ms`)));
    req.on('error', reject);
    req.end(body);
  });
}

async function readBody(res) {
  if (!res) return '';
  if (typeof res === 'string') return res;
  if (Buffer.isBuffer(res)) return res.toString('utf8');
  if (res.body != null) return String(res.body);
  if (res.data != null) return String(res.data);
  if (res.content != null) return String(res.content);
  return '';
}

async function api(command, extra) {
  const payload = Object.assign({ command, languageType: 'CN', content: '' }, extra || {});
  const url = `${API}/forward`;
  const res = await postJson(url, payload);
  const text = await readBody(res);
  let json;
  try { json = JSON.parse(text); } catch (e) {
    throw new Error(`${command} 非 JSON (status=${res.status}): ${text.slice(0, 80)}`);
  }
  if (String(json.errorCode) !== '0' || !json.data) {
    throw new Error(`${command} 错误 code=${json.errorCode} msg=${json.message}`);
  }
  return json.data;
}

let _initCache = null;
let _initAt = 0;
const INIT_TTL = 10 * 60 * 1000;
async function getDataInit(force) {
  const now = Date.now();
  if (!force && _initCache && now - _initAt < INIT_TTL) return _initCache;
  const url = `${API}/getDataInit`;
  const res = await postJson(url, { name: 'John', age: 31, city: 'New York' });
  const text = await readBody(res);
  const json = JSON.parse(text);
  if (String(json.errorCode) !== '0' || !json.data) throw new Error('getDataInit 失败');
  _initCache = json.data;
  _initAt = now;
  log('info', `getDataInit OK: 大类=${(json.data.menu0ListMap || []).length} 线路=${Object.keys(json.data.macVodLinkMap || {}).length}`);
  return json.data;
}

/* ---------------- 工具 ---------------- */
function absUrl(s, base) {
  if (!s) return '';
  const str = String(s);
  if (/^https?:\/\//i.test(str)) return str;
  if (/^\/\//.test(str)) return 'https:' + str;
  try { return new URL(str, base || HOST).toString(); } catch (_) { return ''; }
}

// playId 形如 {id}_pd_{typeMid}[_{line}]；typeMid 是数字，line 可选。
function parsePlayId(raw) {
  const str = String(raw || '');
  const m = str.match(/^(\d+)_pd_(\d+)(?:_(\d+))?$/);
  if (m) return { id: m[1], tm: m[2], line: m[3] ? Number(m[3]) : 0 };
  const parts = str.split('_pd_');
  return { id: parts[0] || '', tm: (parts[1] || '').split('_')[0] || '', line: 0 };
}

function isVideoCategory(mid) {
  return String(mid) === '1';
}

function pickPic(item) {
  return absUrl(item && (item.vod_pic || item.art_pic || item.pic));
}

function mapVod(item, index) {
  if (!item) return null;
  const id = item.id != null ? String(item.id) : '';
  if (!id) return null;
  return {
    vod_id: id,
    vod_name: String(item.vod_name || item.art_name || item.title || '').trim(),
    vod_pic: pickPic(item),
    vod_remarks: String(item.vod_class || item.typeName || item.t_Name || '').trim(),
    vod_content: '',
    type_id: item.typeId2 != null ? String(item.typeId2) : (item.type_id != null ? String(item.type_id) : ''),
    type_name: String(item.t_Name || item.typeName || ''),
  };
}

/* ---------------- home：WEB_GET_ALL 聚合（过滤赌博/图文） ---------------- */
async function home(params, context) {
  try {
    log('info', '[home] 开始 WEB_GET_ALL');
    const data = await api('WEB_GET_ALL');
    const blocks = Array.isArray(data.resultList) ? data.resultList : [];
    const list = [];
    let skipped = 0;
    for (const b of blocks) {
      const mid = b.type_Mid != null ? b.type_Mid : (b.t_type === 'M_VOIDE' ? 1 : 2);
      const name = String(b.t_Name || '');
      if (!isVideoCategory(mid) || BLOCK_WORDS.test(name)) { skipped++; continue; }
      const tlist = Array.isArray(b.t_list) ? b.t_list : [];
      for (const it of tlist) {
        const v = mapVod(it, list.length);
        if (v) { v.type_name = name; list.push(v); }
      }
    }
    log('info', `[home] 板块=${blocks.length} 跳过=${skipped} 汇总视频=${list.length}`);

    // class 取 getDataInit 分类树中 mid=1 的子类（失败则用 WEB_GET_ALL 的板块名兜底）
    let classList = [];
    try {
      const init = await getDataInit(false);
      const menu = Array.isArray(init.menu0ListMap) ? init.menu0ListMap : [];
      for (const m of menu) {
        if (!isVideoCategory(m.typeMid)) continue;
        for (const s of (Array.isArray(m.menu2List) ? m.menu2List : [])) {
          const nm = String(s.typeName2 || '').trim();
          if (!nm || BLOCK_WORDS.test(nm) || !isVideoCategory(s.typeMid2)) continue;
          classList.push({
            type_id: String(s.typeId2),
            type_name: nm,
            type_mid: String(s.typeMid2),
            href: String(s.href || 'video.html'),
          });
        }
      }
    } catch (e) {
      log('warn', `[home] 分类树获取失败，用板块兜底: ${e.message}`);
      for (const b of blocks) {
        const mid = b.type_Mid != null ? b.type_Mid : 2;
        if (!isVideoCategory(mid) || BLOCK_WORDS.test(String(b.t_Name))) continue;
        classList.push({ type_id: String(b.type_id), type_name: String(b.t_Name), type_mid: '1', href: 'video.html' });
      }
    }
    log('info', `[home] 分类=${classList.length}`);
    return { class: classList, list: list.slice(0, 60), filters: {} };
  } catch (e) {
    log('error', `[home] 失败: ${e.message}`);
    return { class: [], list: [], filters: {} };
  }
}

/* ---------------- category：WEB_GET_INFO 分类分页 ---------------- */
async function category(params, context) {
  const p = params || {};
  const typeId = p.type_id || p.categoryId || p.typeId || p.id || '';
  const typeMid = p.type_mid || p.typeMid || '1';
  const page = Math.max(1, Number(p.page || p.pg || 1) || 1);
  try {
    log('info', `[category] typeId=${typeId} typeMid=${typeMid} page=${page}`);
    const data = await api('WEB_GET_INFO', {
      pageNumber: page, RecordsPage: 20,
      typeId: typeId, typeMid: typeMid,
      content: '',
    });
    const rl = Array.isArray(data.resultList) ? data.resultList : [];
    const list = rl.map((it) => mapVod(it, 0)).filter(Boolean);
    const pagecount = Math.max(1, Number(data.pageAllNumber) || 1);
    const total = Number(data.count) || list.length;
    log('info', `[category] ${data.t_Name || ''} 第${page}/${pagecount}页 n=${list.length} total=${total}`);
    return { page, pagecount, limit: 20, total, list };
  } catch (e) {
    log('error', `[category] 失败: ${e.message}`);
    return { page, pagecount: 1, limit: 20, total: 0, list: [] };
  }
}

/* ---------------- detail：WEB_GET_INFO_DETAIL ---------------- */
async function detail(params, context) {
  const p = params || {};
  const raw = p.videoId || p.vod_id || p.video_id || p.vodId || p.id || p.ids || '';
  const typeMid = p.type_Mid || p.typeMid || p.type_mid || '1';
  const str = String(raw);
  // playId 为编码串时先解出真实 id（兼容从播放反向进入详情）
  let id = str;
  let tm = String(typeMid);
  if (/_pd_/.test(str)) {
    const pp = parsePlayId(str);
    id = pp.id;
    if (pp.tm) tm = pp.tm;
  }
  if (!/^\d+$/.test(id)) {
    log('warn', `[detail] 非法 id: ${str}`);
    return { list: [] };
  }
  try {
    log('info', `[detail] id=${id} typeMid=${tm}`);
    const data = await api('WEB_GET_INFO_DETAIL', { type_Mid: tm, id: Number(id) });
    const r = data.result || {};
    if (!r || !r.vod_name) { log('warn', `[detail] 无 result: id=${id}`); return { list: [] }; }

    const serverId = r.vod_server_id;
    let linkMap = {};
    try { linkMap = (await getDataInit(false)).macVodLinkMap || {}; } catch (_) {}
    const links = linkMap[String(serverId)] || {};
    const lines = ['LINK_1', 'LINK_2', 'LINK_3'].map((k) => String(links[k] || '').replace(/\/+$/, '')).filter(Boolean);
    const playSources = [];
    const fromArr = [];
    const urlArr = [];
    lines.forEach((base, i) => {
      const name = ['线路1', '线路2', '线路3'][i] || `线路${i + 1}`;
      const playId = `${id}_pd_${tm}_${i + 1}`; // 第 3 段为线路号；_pd_ 避免与线路合并分隔符 $$$/#/$ 冲突
      playSources.push({ name, episodes: [{ name: '正片', playId }] });
      fromArr.push(name);
      urlArr.push(`正片$${playId}`);
    });
    // 线路映射尚未取到时仍给一个默认线路，保证有播放按钮
    if (!playSources.length) {
      const playId = `${id}_pd_${tm}_1`;
      playSources.push({ name: '默认', episodes: [{ name: '正片', playId }] });
      fromArr.push('默认');
      urlArr.push(`正片$${playId}`);
    }
    // detail 返回的 vod_pic 是相对路径（/video/m3u8/.../1.jpg），需拼线路 PIC_LINK；
    // 列表接口（WEB_GET_ALL / WEB_GET_INFO）返回的才是已带域名的绝对地址。
    let picBase = '';
    const rawPic = String(r.vod_pic || '');
    if (rawPic && !/^https?:\/\//i.test(rawPic)) {
      picBase = String(links.PIC_LINK_1 || links.PIC_LINK_2 || links.PIC_LINK_3 || '').replace(/\/+$/, '');
    }
    const pic = picBase ? (picBase + (rawPic.startsWith('/') ? rawPic : '/' + rawPic)) : pickPic(r);
    const vod = {
      vod_id: id,
      vod_name: String(r.vod_name || ''),
      vod_pic: pic,
      vod_remarks: String(r.typeName || r.vod_time_add || ''),
      vod_content: String(r.vod_class || ''),
      vod_play_sources: playSources,
      vod_play_from: fromArr.join('$$$'),
      vod_play_url: urlArr.join('$$$'),
    };
    log('info', `[detail] ${vod.vod_name} 线路=${lines.length || '默认(待取映射)'} server=${serverId}`);
    return { list: [vod] };
  } catch (e) {
    log('error', `[detail] 失败 id=${id}: ${e.message}`);
    return { list: [] };
  }
}

/* ---------------- search：WEB_GET_INFO content + type ---------------- */
async function search(params, context) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.searchKey || p.kw || '').trim();
  const page = Math.max(1, Number(p.page || p.pg || 1) || 1);
  if (!kw) return { page, pagecount: 1, limit: 20, total: 0, list: [] };
  try {
    log('info', `[search] kw=${kw} page=${page} mid=${SEARCH_MID}`);
    const data = await api('WEB_GET_INFO', {
      pageNumber: page, RecordsPage: 20,
      typeId: 0, typeMid: SEARCH_MID,
      languageType: 'CN', content: kw, type: 1,
    });
    const rl = Array.isArray(data.resultList) ? data.resultList : [];
    const list = rl.map((it) => mapVod(it, 0)).filter(Boolean);
    const pagecount = Math.max(1, Number(data.pageAllNumber) || 1);
    const total = Number(data.count) || list.length;
    log('info', `[search] 命中 total=${total} pages=${pagecount} n=${list.length}`);
    return { page, pagecount, limit: 20, total, list };
  } catch (e) {
    log('error', `[search] 失败: ${e.message}`);
    return { page, pagecount: 1, limit: 20, total: 0, list: [] };
  }
}

/* ---------------- play：拼 LINK_N + vod_url → m3u8 直链 ---------------- */
async function play(params, context) {
  const p = params || {};
  const raw = String(p.playId || p.vod_id || p.videoId || p.id || p.url || '');
  let id = raw;
  let tm = String(p.type_Mid || p.typeMid || '1');
  let line = 0;
  if (/_pd_/.test(raw)) {
    const pp = parsePlayId(raw);
    id = pp.id;
    if (pp.tm) tm = pp.tm;
    if (pp.line) line = pp.line;
  }
  if (!line) line = Number(p.line || p.xl || 0) || 0;
  if (!line) {
    const m = String(p.flag || p.playFrom || p.play_from || '').match(/(\d+)/);
    line = m ? Math.max(1, Number(m[1]) || 1) : 1;
  }
  const header = { 'User-Agent': UA, 'Referer': HOST + '/' };
  const fail = (msg) => {
    log('error', `[play] ${msg}`);
    return { urls: [], flag: '', parse: 0, header, danmaku: '' };
  };
  if (!/^\d+$/.test(id)) return fail(`非法 playId: ${raw}`);
  try {
    log('info', `[play] id=${id} typeMid=${tm} line=${line}`);
    const data = await api('WEB_GET_INFO_DETAIL', { type_Mid: tm, id: Number(id) });
    const r = data.result || {};
    const vodUrl = String(r.vod_url || '');
    if (!vodUrl) return fail(`无 vod_url id=${id}`);
    let linkMap = {};
    try { linkMap = (await getDataInit(false)).macVodLinkMap || {}; } catch (e) { log('warn', `[play] 线路映射获取失败: ${e.message}`); }
    const links = linkMap[String(r.vod_server_id)] || {};
    const key = `LINK_${line}`;
    let base = String(links[key] || '').replace(/\/+$/, '');
    if (!base) {
      // 回退：依次尝试 LINK_1/2/3
      for (const k of ['LINK_1', 'LINK_2', 'LINK_3']) {
        const b = String(links[k] || '').replace(/\/+$/, '');
        if (b) { base = b; log('info', `[play] 线路${line} 无映射，回退 ${k}`); break; }
      }
    }
    if (!base) return fail(`server=${r.vod_server_id} 无线路映射`);
    const url = base + (vodUrl.startsWith('/') ? vodUrl : '/' + vodUrl);
    log('info', `[play] 成功: ${url.slice(0, 150)}`);
    return { urls: [{ name: `线路${line}`, url }], flag: `线路${line}`, parse: 0, header, danmaku: '' };
  } catch (e) {
    return fail(`失败: ${e.message}`);
  }
}

module.exports = { home, category, detail, search, play };

if (runner && typeof runner.run === 'function') {
  try { runner.run(module.exports); } catch (_) {}
}
