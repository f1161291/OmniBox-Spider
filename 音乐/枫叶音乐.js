// @name 枫叶音乐
// @author
// @description 枫叶音乐（原 fy-musicbox-api.mu-jie.cc 接口域名失效，v1.1.0 迁移到网易云公开接口 + Meting 302 全曲解析，保留歌单目录与单曲播放流程）
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/音乐/枫叶音乐.js

const http = require("http");
const https = require("https");
const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");

const NETEASE = "https://music.163.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";
const MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1";
const AUDIO_HEADER = { "User-Agent": MOBILE_UA, Referer: "https://music.163.com/" };

const CATEGORIES = [
  { type_id: "华语", type_name: "华语" },
  { type_id: "流行", type_name: "流行" },
  { type_id: "摇滚", type_name: "摇滚" },
  { type_id: "民谣", type_name: "民谣" },
  { type_id: "电子", type_name: "电子" },
  { type_id: "轻音乐", type_name: "轻音乐" },
  { type_id: "影视原声", type_name: "影视原声" },
  { type_id: "中国风", type_name: "中国风" },
  { type_id: "古典", type_name: "古典" },
  { type_id: "纯音乐", type_name: "纯音乐" },
  { type_id: "ACG", type_name: "ACG" },
  { type_id: "欧美", type_name: "欧美" },
  { type_id: "粤语", type_name: "粤语" },
];

function logInfo(msg, data) {
  try { OmniBox.log("info", `[枫叶音乐] ${msg}${data !== undefined ? ": " + (typeof data === "string" ? data : JSON.stringify(data)) : ""}`); } catch (_) {}
}

function logError(msg, err) {
  try { OmniBox.log("error", `[枫叶音乐] ${msg}: ${err && err.message ? err.message : err}`); } catch (_) {}
}

function bodyText(res) {
  if (!res) return "";
  if (typeof res === "string") return res;
  const b = res.body !== undefined ? res.body : (res.data !== undefined ? res.data : "");
  return typeof b === "string" ? b : JSON.stringify(b || {});
}

async function getJson(url, fallback = {}) {
  const res = await OmniBox.request(url, {
    method: "GET",
    headers: { "User-Agent": UA, Referer: "https://music.163.com/", Accept: "application/json, text/plain, */*" },
    timeout: 12000,
  });
  const code = Number(res && (res.statusCode || res.status) || 200);
  if (code >= 400) throw new Error(`HTTP ${code} @ ${url}`);
  try { return JSON.parse(bodyText(res) || "{}"); } catch (_) { return fallback; }
}

function picUrl(u, size = "300y300") {
  if (!u) return "";
  const clean = String(u).replace(/\?param=\d+y\d+$/i, "");
  if (!/^https?:\/\//i.test(clean)) return clean;
  return `${clean.replace(/^http:\/\//i, "https://")}?param=${size}`;
}

function artistName(song = {}) {
  return (song.ar || song.artists || []).map(a => a.name).filter(Boolean).join("/") || song.artist || "";
}

function formatCount(n) {
  n = Number(n || 0);
  if (n >= 100000000) return `${(n / 100000000).toFixed(1)}亿`;
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return String(n || 0);
}

function encodeMeta(obj) {
  return "fymusic:" + Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

function decodeMeta(playId) {
  const raw = String(playId || "");
  if (raw.startsWith("fymusic:")) {
    try { return JSON.parse(Buffer.from(raw.slice(8), "base64").toString("utf8")); } catch (_) { return {}; }
  }
  if (raw.startsWith("song@")) return { id: raw.slice(5) };
  if (raw.startsWith("songplay:")) {
    try { return JSON.parse(Buffer.from(raw.slice(9), "base64").toString("utf8")); } catch (_) { return {}; }
  }
  if (/^\d+$/.test(raw)) return { id: raw };
  const m = raw.match(/[?&]id=(\d+)/);
  if (m) return { id: m[1] };
  return {};
}

function makeSongItem(song, defaultPic = "") {
  const art = artistName(song);
  return {
    vod_id: `song@${song.id}`,
    vod_name: art ? `${song.name} - ${art}` : (song.name || "歌曲"),
    vod_pic: picUrl((song.al && song.al.picUrl) || (song.album && song.album.picUrl) || song.picUrl || defaultPic, "300y300"),
    vod_remarks: art || (song.al && song.al.name) || "歌曲",
    type_id: "music",
    type_name: "音乐",
    vod_tag: "music",
  };
}

function headOnce(urlStr, timeoutMs = 6000) {
  return new Promise((resolve) => {
    try {
      const u = new URL(urlStr);
      const mod = u.protocol === "http:" ? http : https;
      const req = mod.request({
        protocol: u.protocol, hostname: u.hostname, port: u.port || undefined,
        path: u.pathname + u.search, method: "HEAD",
        headers: { "User-Agent": UA, Accept: "*/*" },
        timeout: timeoutMs, rejectUnauthorized: false,
      }, (res) => {
        res.resume();
        resolve({
          status: res.statusCode,
          location: res.headers.location || "",
          ct: String(res.headers["content-type"] || ""),
          size: Number(res.headers["content-length"] || 0),
        });
      });
      req.on("timeout", () => { req.destroy(); resolve(null); });
      req.on("error", () => resolve(null));
      req.end();
    } catch (_) { resolve(null); }
  });
}

async function resolveMetingHead(startUrl) {
  let cur = startUrl;
  for (let hop = 0; hop < 5; hop++) {
    const r = await headOnce(cur);
    if (!r) return null;
    if ([301, 302, 303, 307, 308].includes(r.status) && r.location) {
      cur = new URL(r.location, cur).href;
      continue;
    }
    let hostOk = false;
    try { hostOk = /music\.126\.net$/i.test(new URL(cur).hostname); } catch (_) {}
    if (r.status >= 200 && r.status < 300 && (hostOk || r.ct.includes("audio/")) && (!r.size || r.size > 1000000)) {
      return cur.replace(/^http:\/\//i, "https://");
    }
    return null;
  }
  return null;
}

async function getEnhanceUrl(songId, br) {
  try {
    const json = await getJson(`${NETEASE}/api/song/enhance/player/url?ids=[${encodeURIComponent(songId)}]&br=${br}`, {});
    const d = (json.data || [])[0] || {};
    if (d.code !== 200 || !d.url) return null;
    const u = String(d.url).replace(/^http:\/\//i, "https://");
    const preview = /jd-musicrep-ts/i.test(u) || (d.size && d.size < 2000000);
    return { url: u, size: Number(d.size || 0), preview, br };
  } catch (_) {
    return null;
  }
}

async function resolveSongUrls(songId) {
  const urls = [];
  const seen = new Set();
  const push = (name, url) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    urls.push({ name, url });
  };
  const [eFull, e320, m1, m2] = await Promise.all([
    getEnhanceUrl(songId, 999000),
    getEnhanceUrl(songId, 320000),
    resolveMetingHead(`https://api.qijieya.cn/meting/?server=netease&type=url&id=${encodeURIComponent(songId)}`),
    resolveMetingHead(`https://api.injahow.cn/meting/?server=netease&type=url&id=${encodeURIComponent(songId)}`),
  ]);
  for (const c of [eFull, e320].filter(Boolean)) {
    if (!c.preview && c.size >= 2000000) push(c.br >= 900000 ? "高品质全曲" : "标准全曲", c.url);
  }
  if (m1) push("音乐专线一", m1);
  if (m2) push("音乐专线二", m2);
  for (const c of [eFull, e320].filter(Boolean)) if (!c.preview) push("官方直链", c.url);
  if (!urls.length) {
    for (const c of [eFull, e320].filter(Boolean)) push("试听片段", c.url);
  }
  return urls;
}

async function getLyric(songId) {
  try {
    const json = await getJson(`${NETEASE}/api/song/lyric?id=${encodeURIComponent(songId)}&lv=1&kv=1&tv=-1`, {});
    let lrc = (json.lrc && json.lrc.lyric) || "";
    if (json.tlyric && json.tlyric.lyric) lrc += `\n\n【翻译】\n${json.tlyric.lyric}`;
    return lrc.trim();
  } catch (_) {
    return "";
  }
}

async function home(params, context) {
  logInfo("进入首页，获取分类");
  let list = [];
  try {
    const listRes = await category({ categoryId: CATEGORIES[0].type_id, page: 1 }, context);
    list = (listRes.list || []).slice(0, 20);
  } catch (_) {}
  return { class: CATEGORIES, filters: {}, list };
}

async function category(params, context) {
  const categoryId = String(params.categoryId || params.type_id || CATEGORIES[0].type_id);
  const pg = Math.max(parseInt(params.page || "1", 10) || 1, 1);
  logInfo(`请求分类: ${categoryId}, 页码: ${pg}`);

  try {
    if (categoryId.includes("@") && !categoryId.startsWith("cat:")) {
      const playlistId = categoryId.split("@")[0];
      const json = await getJson(`${NETEASE}/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}`, {});
      const tracks = (json.playlist && json.playlist.tracks) || (json.result && json.result.tracks) || [];
      const cover = picUrl(json.playlist && (json.playlist.coverImgUrl || json.playlist.picUrl), "300y300");
      const list = tracks.map(t => makeSongItem(t, cover));
      return { list, page: pg, pagecount: pg, total: list.length };
    }

    const cat = categoryId.replace(/^cat:/, "");
    const limit = 30;
    const offset = (pg - 1) * limit;
    const json = await getJson(`${NETEASE}/api/playlist/list?cat=${encodeURIComponent(cat)}&limit=${limit}&offset=${offset}&order=hot`, {});
    const playlists = json.playlists || [];
    const list = playlists.map(pl => ({
      vod_id: `${pl.id}@`,
      vod_name: pl.name || "歌单",
      vod_pic: picUrl(pl.coverImgUrl, "300y300"),
      vod_remarks: `${formatCount(pl.playCount)} 播放量`,
      vod_tag: "folder",
      type_id: "music",
      type_name: "音乐",
    }));
    const hasMore = typeof json.total === "number" ? offset + list.length < json.total : list.length >= limit;
    return { list, page: pg, pagecount: hasMore ? pg + 1 : pg, total: json.total || offset + list.length };
  } catch (e) {
    logError("分类请求失败", e);
    return { list: [], page: pg, pagecount: pg, total: 0 };
  }
}

async function search(params, context) {
  const wd = String(params.keyword || params.wd || "").trim();
  const pg = Math.max(parseInt(params.page || "1", 10) || 1, 1);
  logInfo(`搜索关键词: ${wd}, 页码: ${pg}`);
  if (!wd) return { list: [], page: pg, pagecount: pg, total: 0 };
  try {
    const limit = 20;
    const offset = (pg - 1) * limit;
    const json = await getJson(`${NETEASE}/api/search/get?s=${encodeURIComponent(wd)}&type=1&offset=${offset}&limit=${limit}`, {});
    const songs = (json.result && json.result.songs) || [];
    const picMap = {};
    const ids = songs.filter(s => s && s.id).map(s => s.id).slice(0, 20);
    if (ids.length) {
      try {
        const dj = await getJson(`${NETEASE}/api/song/detail?ids=[${ids.join(",")}]`, {});
        for (const sd of dj.songs || []) {
          const p = (sd.al && sd.al.picUrl) || (sd.album && sd.album.picUrl) || sd.picUrl || "";
          if (p) picMap[sd.id] = p;
        }
      } catch (_) {}
    }
    const list = songs.filter(s => s && s.id).map(s => {
      const it = makeSongItem(s, picMap[s.id] || "");
      if (picMap[s.id]) it.vod_pic = picUrl(picMap[s.id], "300y300");
      return it;
    });
    return { list, page: pg, pagecount: list.length >= limit ? pg + 1 : pg, total: (json.result && json.result.songCount) || offset + list.length };
  } catch (e) {
    logError("搜索失败", e);
    return { list: [], page: pg, pagecount: 1, total: 0 };
  }
}

async function detail(params, context) {
  const rawVideoId = String(params.videoId || params.vod_id || params.id || "");
  logInfo(`请求详情 ID: ${rawVideoId}`);
  try {
    // 兼容 folder 类型的歌单 ID 被宿主直接传给 detail 的情况
    if (rawVideoId.includes("@") && !rawVideoId.startsWith("song@") && !rawVideoId.startsWith("songplay:")) {
      const playlistId = rawVideoId.split("@")[0];
      const json = await getJson(`${NETEASE}/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}`, {});
      const pl = json.playlist || json.result || {};
      const tracks = pl.tracks || [];
      const pic = picUrl(pl.coverImgUrl || pl.picUrl, "500y500");
      const episodes = tracks.filter(t => t && t.id).map(t => {
        const it = makeSongItem(t, pic);
        return { name: it.vod_name, playId: encodeMeta({ id: String(t.id), name: t.name || "", artist: artistName(t), pic: picUrl((t.al && t.al.picUrl) || (t.album && t.album.picUrl) || pic, "500y500") }) };
      });
      const name = pl.name || "歌单";
      const legacy = episodes.map(ep => `${ep.name.replace(/[$#]/g, " ")}$${ep.playId}`).join("#");
      return {
        list: [{
          vod_id: rawVideoId, vod_name: name, vod_pic: pic,
          vod_content: pl.description || name,
          vod_play_sources: [{ name: "音乐专线", episodes }],
          vod_play_from: "音乐专线", vod_play_url: legacy,
        }],
      };
    }

    const meta = decodeMeta(rawVideoId);
    const sid = String(meta.id || "");
    if (!sid) return { list: [] };
    const json = await getJson(`${NETEASE}/api/song/detail?ids=[${encodeURIComponent(sid)}]`, {});
    const song = (json.songs || [])[0];
    if (!song) return { list: [] };
    const it = makeSongItem(song);
    const pic = picUrl((song.al && song.al.picUrl) || (song.album && song.album.picUrl), "500y500");
    const name = it.vod_name;
    const playId = encodeMeta({ id: sid, name: song.name || "", artist: artistName(song), pic });
    return {
      list: [{
        vod_id: rawVideoId, vod_name: name, vod_pic: pic,
        vod_actor: artistName(song),
        vod_remarks: (song.al && song.al.name) || "",
        vod_content: `歌手：${artistName(song)}\n专辑：${(song.al && song.al.name) || ""}`,
        vod_play_sources: [{ name: "音乐专线", episodes: [{ name, playId }] }],
        vod_play_from: "音乐专线",
        vod_play_url: `${name.replace(/[$#]/g, " ")}$${playId}`,
      }],
    };
  } catch (e) {
    logError("详情获取失败", e);
    return { list: [] };
  }
}

async function play(params, context) {
  const playId = String(params.playId || "").trim();
  logInfo(`准备播放 ID: ${playId}`);
  try {
    const meta = decodeMeta(playId);
    const songId = String(meta.id || "");
    if (!songId) throw new Error("无法解析 songId");

    const [urls, lrc] = await Promise.all([resolveSongUrls(songId), getLyric(songId)]);
    if (!urls.length) throw new Error("未获取到可用播放地址");

    logInfo("最终播放地址", urls[0].url.slice(0, 100));
    const res = {
      urls,
      url: urls[0].url,
      parse: 0,
      header: AUDIO_HEADER,
      ...(lrc ? { lrc } : {}),
    };
    return res;
  } catch (e) {
    logError("播放失败", e);
    return { urls: [], parse: 0, header: AUDIO_HEADER };
  }
}

module.exports = { home, category, search, detail, play };
runner.run(module.exports);
