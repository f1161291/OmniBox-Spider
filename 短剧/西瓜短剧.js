// @name 西瓜短剧
// @author 梦
// @description 西瓜短剧 xgshort.com：分类/搜索/详情/选集播放。站点受 Cloudflare 保护，支持可选 Cookie / cf_clearance / FlareSolverr（原 xiguaduanju.com 源播放失效，已替换）。
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/短剧/西瓜短剧.js

const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");
const axios = require("axios");

const DEFAULT_HOSTS = ["https://www.xgshort.com", "https://m.xgshort.com"];
const HOST_ENV = String(process.env.XGSHORT_HOST || "").trim();
const HOST_LIST = Array.from(new Set([HOST_ENV, ...DEFAULT_HOSTS].filter(Boolean).map((h) => String(h).replace(/\/+$/, ""))));
const TOKEN = String(process.env.XGSHORT_TOKEN || "").trim();
const COOKIE = String(process.env.XGSHORT_COOKIE || "").trim();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const FLARE_URL = String(process.env.XGSHORT_FLARESOLVERR_URL || process.env.FLARESOLVERR_URL || "").trim().replace(/\/+$/, "");
const FLARE_SESSION = String(process.env.XGSHORT_FLARESOLVERR_SESSION || "xgshort").trim();
const FLARE_TIMEOUT = Math.max(10000, parseInt(process.env.XGSHORT_FLARESOLVERR_TIMEOUT || "60000", 10) || 60000);
const API_PREFIXES = ["/api", ""];
const UA_PROFILES = [
  UA,
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
];

const CLASS_LIST = [
  { type_id: "all", type_name: "全部" },
  { type_id: "hot", type_name: "热播" },
  { type_id: "new", type_name: "最新" },
  { type_id: "recommend", type_name: "推荐" },
  { type_id: "1", type_name: "都市" },
  { type_id: "2", type_name: "爱情" },
  { type_id: "3", type_name: "古装" },
  { type_id: "4", type_name: "悬疑" },
  { type_id: "5", type_name: "逆袭" },
  { type_id: "6", type_name: "甜宠" },
  { type_id: "7", type_name: "穿越" },
  { type_id: "8", type_name: "重生" },
];

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function text(v) { return String(v == null ? "" : v).trim(); }
function log(level, msg) { return OmniBox.log(level, `[西瓜短剧] ${msg}`); }

function bodyText(res) {
  const b = res && typeof res === "object" && "body" in res ? res.body : res;
  if (Buffer.isBuffer(b) || b instanceof Uint8Array) return b.toString("utf8");
  return String(b || "");
}

function isBlocked(status, body) {
  if (status === 403 || status === 429 || status === 503) return true;
  return /Attention Required!|Cloudflare|Sorry, you have been blocked|Just a moment|cf-chl-|cf_chl_|Enable JavaScript and cookies|Access denied/i.test(body);
}

function absUrl(u, base) {
  if (!u) return "";
  try { return new URL(String(u), base).href; } catch (_) { return ""; }
}

function makeHeaders(host, ua, withJson) {
  const h = {
    "User-Agent": ua || UA,
    Accept: "application/json, text/plain, */*, text/html;q=0.9",
    "Accept-Language": "zh-CN,zh;q=0.9",
    Referer: `${host}/`,
    Origin: host,
  };
  if (TOKEN) h.Authorization = /^Bearer\s/i.test(TOKEN) ? TOKEN : `Bearer ${TOKEN}`;
  if (COOKIE) h.Cookie = COOKIE;
  if (withJson) h["Content-Type"] = "application/json; charset=utf-8";
  return h;
}

async function flareRequest(url) {
  if (!FLARE_URL) throw new Error("未配置 FLARESOLVERR_URL");
  const payload = { cmd: "request.get", url, maxTimeout: FLARE_TIMEOUT, session: FLARE_SESSION };
  const res = await axios.post(FLARE_URL, payload, { timeout: FLARE_TIMEOUT + 5000 });
  if (res.status !== 200 || !res.data || res.data.status !== "ok" || !res.data.solution) {
    throw new Error(`FlareSolverr status=${res.status} body=${text(res.data && res.data.message)}`);
  }
  const sol = res.data.solution;
  const cookies = Array.isArray(sol.cookies) ? sol.cookies : [];
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const ua = text(sol.userAgent) || UA;
  return { statusCode: 200, body: text(sol.response), cookie, ua, viaFlare: true };
}

async function httpRequest(url, ua, tries) {
  const res = await OmniBox.request(url, { method: "GET", headers: makeHeaders(tries.host, ua), timeout: 20000 });
  return { statusCode: Number(res && res.statusCode) || 0, body: bodyText(res), cookie: "", ua, viaFlare: false };
}

async function requestOnce(url, host, withJson) {
  await log("info", `[request] ${url}`);
  let lastErr = null;
  for (const ua of UA_PROFILES) {
    try {
      const res = await OmniBox.request(url, { method: "GET", headers: makeHeaders(host, ua, withJson), timeout: 20000 });
      const out = { statusCode: Number(res && res.statusCode) || 0, body: bodyText(res), host, ua };
      if (!isBlocked(out.statusCode, out.body)) return out;
      lastErr = new Error(`CF blocked status=${out.statusCode}`);
    } catch (e) {
      lastErr = e;
    }
  }
  if (FLARE_URL) {
    try {
      const solved = await flareRequest(url);
      if (!isBlocked(solved.statusCode, solved.body)) return { ...solved, host };
      lastErr = new Error("FlareSolverr 仍返回拦截页");
    } catch (e) {
      lastErr = e;
      await log("warn", `[cf] FlareSolverr 失败: ${e.message}`);
    }
  }
  throw lastErr || new Error(`请求失败 ${url}`);
}

function parseJson(body, url) {
  let cleaned = String(body || "").replace(/^\s*﻿/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const m = cleaned.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (m) {
      try { return JSON.parse(m[1]); } catch (_) {}
    }
    throw new Error(`非 JSON 响应 @ ${url}: ${cleaned.slice(0, 120)}`);
  }
}

async function getJsonPaths(paths) {
  let lastErr = null;
  for (const host of HOST_LIST) {
    for (const p of paths) {
      const url = `${host}${p.startsWith("/") ? p : "/" + p}`;
      try {
        const res = await requestOnce(url, host);
        const obj = parseJson(res.body, url);
        if (obj && typeof obj === "object") return obj;
      } catch (e) {
        lastErr = e;
        await log("warn", `[request] ${e.message}`);
      }
    }
  }
  throw lastErr || new Error("所有域名/接口均失败");
}

function firstArray(...values) {
  for (const v of values) if (Array.isArray(v) && v.length) return v;
  return [];
}

function pick(obj, keys) {
  for (const k of keys) {
    const v = obj && obj[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
}

function pickItem(obj) {
  const nested = pick(obj, ["series", "seriesInfo", "drama", "video", "item", "data"]);
  if (nested && typeof nested === "object" && !Array.isArray(nested)) return Object.assign({}, nested, obj);
  return obj || {};
}

function mapVod(raw, host) {
  const it = pickItem(raw);
  const id = text(pick(it, ["seriesShortId", "seriesId", "shortId", "id", "videoId", "vid", "series_id"]));
  const title = text(pick(it, ["title", "name", "seriesName", "vodName", "dramaName"]));
  const coverRaw = text(pick(it, ["cover", "coverUrl", "image", "img", "poster", "thumb", "pic", "vodPic"]));
  const cover = absUrl(coverRaw, (host || (HOST_LIST[0] || "https://www.xgshort.com")) + "/");
  const epCount = pick(it, ["episodeCount", "totalEpisodes", "totalChapterNum", "episodesCount", "chapterCount", "total"]);
  const score = pick(it, ["score", "rating", "scoreNum"]);
  const remarksParts = [];
  if (epCount) remarksParts.push(`更新至${epCount}集`);
  if (score) remarksParts.push(`${score}分`);
  const views = pick(it, ["playCount", "viewCount", "views", "hot"]);
  if (views) remarksParts.push(`${views}播放`);
  return {
    vod_id: id,
    vod_name: title,
    vod_pic: cover,
    vod_remarks: remarksParts.join(" · "),
    vod_year: text(pick(it, ["year", "releaseYear"])),
    vod_area: text(pick(it, ["area", "region"])) || "中国",
    vod_content: text(pick(it, ["description", "desc", "intro", "summary"])),
    type_id: text(pick(it, ["categoryId", "genreId", "typeId"])) || "all",
    type_name: text(pick(it, ["categoryName", "genreName", "typeName"])) || "短剧",
  };
}

function collectVodList(obj, host) {
  const data = obj && obj.data !== undefined ? obj.data : obj;
  const containers = [];
  if (Array.isArray(data)) containers.push(data);
  else if (data && typeof data === "object") {
    containers.push(firstArray(data.list, data.records, data.items, data.seriesList, data.videoList, data.videos, data.data));
    for (const key of ["modules", "moduleList", "sections", "rows", "groups"]) {
      const arr = data[key];
      if (Array.isArray(arr)) {
        for (const sec of arr) {
          const inner = sec && typeof sec === "object"
            ? firstArray(sec.seriesList, sec.videos, sec.list, sec.items, sec.data, sec.contents)
            : [];
          if (inner.length) containers.push(inner);
        }
      }
    }
  }
  const seen = new Set();
  const out = [];
  for (const arr of containers) {
    for (const raw of arr) {
      const v = mapVod(raw, host);
      if (!v.vod_id || seen.has(v.vod_id)) continue;
      seen.add(v.vod_id);
      out.push(v);
    }
  }
  return out;
}

function hasMore(obj, list, page) {
  const d = obj && obj.data !== undefined ? obj.data : obj;
  if (!d || typeof d !== "object") return false;
  if (d.hasNextPage === true || d.hasMore === true) return true;
  if (d.hasNextPage === false || d.hasMore === false) return false;
  const pc = pick(d, ["pagecount", "pageCount", "totalPage", "totalPages"]);
  if (pc != null && Number(pc) > 0) return page < Number(pc);
  const total = pick(d, ["total", "totalCount"]);
  if (total != null && Number(total) > 0) return page * Math.max(list.length, 20) < Number(total);
  return list.length >= 20;
}

function resultPage(page, list, obj) {
  return {
    page,
    pagecount: page + (hasMore(obj, list, page) ? 1 : 0),
    total: page * Math.max(list.length, 20) + (hasMore(obj, list, page) ? 1 : 0),
    list,
  };
}

async function home() {
  try {
    let obj = null;
    try {
      obj = await getJsonPaths(["/api/home/gethomemodules?channeid=1", "/api/home/categories", "/api/home/modules"]);
    } catch (_) {}
    try {
      const cat = await getJsonPaths(["/api/home/categories", "/api/categories"]);
      const cats = collectVodList(cat, HOST_LIST[0]);
      if (cats.length) {
        const dynamic = cats.slice(0, 20).map((v) => ({ type_id: v.vod_id, type_name: v.vod_name })).filter((c) => c.type_id && c.type_name);
        if (dynamic.length) CLASS_LIST.splice(0, CLASS_LIST.length, ...dynamic, ...CLASS_LIST.slice(0, 4));
      }
    } catch (_) {}
    const list = obj ? collectVodList(obj, HOST_LIST[0]) : [];
    await log("info", `home list=${list.length}`);
    return { class: CLASS_LIST, list };
  } catch (e) {
    await log("error", `home ${e.message}`);
    return { class: CLASS_LIST, list: [] };
  }
}

function categoryUrl(tid, page) {
  const n = /^\d+$/.test(tid) ? tid : "";
  return [
    `/api/list/getlist?categoryId=${encodeURIComponent(tid)}&page=${page}&size=20`,
    `/api/video/list?categoryId=${encodeURIComponent(tid)}&page=${page}&size=20`,
    `/api/home/getlist?channelId=${encodeURIComponent(tid)}&page=${page}&size=20`,
    `/api/home/getserieslist?channeid=${encodeURIComponent(n || tid)}&page=${page}&size=20`,
    `/api/list?categoryId=${encodeURIComponent(tid)}&page=${page}&size=20`,
  ];
}

async function category(params) {
  const tid = text(params.categoryId || params.type_id || "all") || "all";
  const page = Math.max(1, parseInt(params.page || 1, 10) || 1);
  try {
    const obj = await getJsonPaths(categoryUrl(tid, page));
    const list = collectVodList(obj, HOST_LIST[0]);
    await log("info", `category tid=${tid} page=${page} list=${list.length}`);
    return resultPage(page, list, obj);
  } catch (e) {
    await log("error", `category ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function search(params) {
  const kw = text(params.keyword || params.wd || params.key);
  const page = Math.max(1, parseInt(params.page || 1, 10) || 1);
  if (!kw) return { page, pagecount: 0, total: 0, list: [] };
  const q = encodeURIComponent(kw);
  try {
    const obj = await getJsonPaths([
      `/api/search/result?keyword=${q}&page=${page}&size=20`,
      `/api/search?keywords=${q}&page=${page}&size=20`,
      `/api/video/search?keyword=${q}&page=${page}&size=20`,
      `/api/search/search?keyword=${q}&page=${page}&size=20`,
    ]);
    const list = collectVodList(obj, HOST_LIST[0]);
    await log("info", `search kw=${kw} page=${page} list=${list.length}`);
    return resultPage(page, list, obj);
  } catch (e) {
    await log("error", `search ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

function pickEpisodeArray(raw, host) {
  const data = raw && raw.data !== undefined ? raw.data : raw;
  const arr = firstArray(
    data && data.episodes,
    data && data.episodeList,
    data && data.videoList,
    data && data.videos,
    data && data.list,
    data && data.items,
    data && data.records,
    Array.isArray(data) ? data : []
  );
  return arr.map((ep, idx) => {
    const e = pickItem(ep);
    const epId = text(pick(e, ["episodeId", "episode_id", "videoId", "video_id", "vid", "id", "seriesShortId"]));
    const playId = text(pick(e, ["playUrl", "play_url", "videoUrl", "video_url", "downloadUrl", "download_url", "url", "m3u8", "mp4"]));
    const name = text(pick(e, ["title", "name", "episodeTitle", "episodeName"])) || `第${idx + 1}集`;
    return { name, epId, playId };
  });
}

async function detail(params) {
  const id = text(params.videoId || params.id || params.vod_id);
  if (!id) return { list: [] };
  const eid = encodeURIComponent(id);
  try {
    const raw = await getJsonPaths([
      `/api/video/episodes?seriesShortId=${eid}&page=1&size=200`,
      `/api/video/detail?seriesShortId=${eid}`,
      `/api/video/getvideo?seriesShortId=${eid}`,
      `/api/video/episodes?seriesId=${eid}&page=1&size=200`,
    ]);
    const data = raw && raw.data !== undefined ? raw.data : raw;
    const meta = pickItem(data);
    const vodName = text(pick(meta, ["title", "name", "seriesName", "vodName"]));
    const vodPic = absUrl(text(pick(meta, ["cover", "coverUrl", "image", "img", "poster", "pic"])), (HOST_LIST[0] || "") + "/");
    const episodes = pickEpisodeArray(raw, HOST_LIST[0]);
    const playSources = episodes.length
      ? [{ name: "西瓜短剧", episodes: episodes.map((ep) => ({ name: ep.name, playId: ep.playId || ep.epId })) }]
      : [];
    await log("info", `detail id=${id} episodes=${episodes.length}`);
    return {
      list: [{
        vod_id: id,
        vod_name: vodName,
        vod_pic: vodPic,
        vod_remarks: episodes.length ? `更新至${episodes.length}集` : "",
        vod_content: text(pick(meta, ["description", "desc", "intro"])),
        vod_play_sources: playSources,
      }],
    };
  } catch (e) {
    await log("error", `detail ${e.message}`);
    return { list: [] };
  }
}

async function play(params) {
  const pid = text(params.playId || params.id || params.vod_id);
  if (!pid) return { parse: 0, urls: [], header: {} };
  const urls = [];
  if (/^https?:\/\//i.test(pid)) {
    urls.push({ name: "西瓜短剧", url: pid });
  } else {
    const eid = encodeURIComponent(pid);
    try {
      const raw = await getJsonPaths([
        `/api/video/play?episodeId=${eid}`,
        `/api/video/getplayurl?episodeId=${eid}`,
        `/api/video/episode?episodeId=${eid}`,
      ]);
      const data = raw && raw.data !== undefined ? raw.data : raw;
      const d = pickItem(data);
      const candidates = firstArray(
        d && d.qualities,
        d && d.urls,
        d && d.playUrls,
        d && d.links,
        Array.isArray(d) ? d : []
      );
      for (const c of candidates) {
        const it = pickItem(c);
        const url = text(pick(it, ["playUrl", "play_url", "videoUrl", "video_url", "downloadUrl", "download_url", "url", "m3u8", "mp4"]));
        if (!url) continue;
        urls.push({ name: text(pick(it, ["title", "quality", "name"])) || "西瓜短剧", url: absUrl(url, (HOST_LIST[0] || "") + "/") || url });
      }
      if (!urls.length) {
        const one = text(pick(d, ["playUrl", "play_url", "videoUrl", "video_url", "downloadUrl", "download_url", "url", "m3u8", "mp4"]));
        if (one) urls.push({ name: "西瓜短剧", url: absUrl(one, (HOST_LIST[0] || "") + "/") || one });
      }
    } catch (e) {
      await log("error", `play ${e.message}`);
    }
  }
  await log("info", `play pid=${pid} urls=${urls.length}`);
  return { parse: 0, urls, header: {} };
}
