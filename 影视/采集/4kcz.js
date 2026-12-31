// @name 厂长资源
// @author 梦
// @description 厂长资源官方采集接口（苹果CMS）直连播放
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/4kcz.js

const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const API_POOL = (() => {
  const env = String(process.env.SITE_API || process.env.CZ_API || "").trim();
  const list = [];
  if (env) list.push(env);
  list.push("https://api.changzhang.tv/api.php/provide/vod", "http://api.changzhang.tv/api.php/provide/vod");
  return [...new Set(list.map((u) => (u.includes("/api.php") ? u.replace(/\/+$/, "") : u.replace(/\/+$/, "") + "/api.php/provide/vod")))];
})();
let activeApi = API_POOL[0];
let classCache = null;

const DEFAULT_CLASSES = [
  { type_id: "1", type_name: "电影" },
  { type_id: "2", type_name: "电视剧" },
  { type_id: "4", type_name: "动漫" },
  { type_id: "3", type_name: "综艺" },
  { type_id: "5", type_name: "短剧" },
];

function text(v) { return v == null ? "" : String(v).trim(); }
function cleanHtml(s) {
  return text(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
}

async function fetchApi(query) {
  const ordered = API_POOL.includes(process.env.SITE_API || "") && process.env.SITE_API
    ? API_POOL.filter((u) => u === process.env.SITE_API || u.startsWith(process.env.SITE_API.replace(/\/+$/, "")))
    : [activeApi, ...API_POOL.filter((u) => u !== activeApi)];
  const list = ordered.length ? ordered : API_POOL;
  for (const base of list) {
    try {
      const qs = Object.keys(query).map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`).join("&");
      const res = await OmniBox.request(`${base}?${qs}`, {
        method: "GET",
        timeout: 12000,
        headers: { "User-Agent": UA, Accept: "application/json,*/*", Referer: "https://www.changzhang.tv/" },
      });
      if (!res || res.statusCode !== 200 || !res.body) continue;
      const data = typeof res.body === "string" ? JSON.parse(res.body) : res.body;
      if (data && data.code === 1) {
        activeApi = base;
        if (Array.isArray(data.class) && data.class.length) classCache = data.class;
        return data;
      }
    } catch (e) {
      OmniBox.log("warn", `[4kcz] API ${base} 失败: ${e.message || e}`);
    }
  }
  return {};
}

function mapItem(it) {
  return {
    vod_id: text(it.vod_id),
    vod_name: cleanHtml(it.vod_name),
    vod_pic: text(it.vod_pic),
    vod_remarks: cleanHtml(it.vod_remarks || it.type_name || ""),
    type_id: text(it.type_id),
    type_name: cleanHtml(it.type_name || ""),
    vod_year: text(it.vod_year || ""),
  };
}

function mapDetail(d) {
  const sources = [];
  const froms = text(d.vod_play_from).split("$$$");
  const urlsArr = text(d.vod_play_url).split("$$$");
  for (let i = 0; i < froms.length; i++) {
    const flag = froms[i];
    // 只选 m3u8 直链线路（changzhangm3u8 直接给 m3u8，changzhang 给分享页）
    if (flag !== "changzhangm3u8" && !/^changzhangm3u8/i.test(flag)) continue;
    const eps = (urlsArr[i] || "").split("#").map((seg) => {
      const idx = seg.indexOf("$");
      if (idx < 0) return null;
      const name = seg.slice(0, idx);
      const url = seg.slice(idx + 1);
      if (!/^https?:\/\//.test(url)) return null;
      return { name, playId: url };
    }).filter(Boolean);
    if (eps.length) sources.push({ name: "厂长高清", episodes: eps });
  }
  if (!sources.length) {
    // 兜底：任何含 m3u8 直链的线路
    for (let i = 0; i < froms.length; i++) {
      const eps = (urlsArr[i] || "").split("#").map((seg) => {
        const idx = seg.indexOf("$");
        if (idx < 0) return null;
        const url = seg.slice(idx + 1);
        if (!/\.m3u8(\?|$)/i.test(url)) return null;
        return { name: seg.slice(0, idx), playId: url };
      }).filter(Boolean);
      if (eps.length) sources.push({ name: froms[i] || "默认", episodes: eps });
    }
  }
  return {
    vod_id: text(d.vod_id),
    vod_name: cleanHtml(d.vod_name),
    vod_pic: text(d.vod_pic),
    vod_remarks: cleanHtml(d.vod_remarks || ""),
    vod_year: text(d.vod_year || ""),
    vod_area: text(d.vod_area || ""),
    vod_actor: text(d.vod_actor || ""),
    vod_director: text(d.vod_director || ""),
    vod_content: cleanHtml(d.vod_content || ""),
    type_id: text(d.type_id || ""),
    type_name: text(d.type_name || ""),
    vod_play_sources: sources,
  };
}

async function home(params, context) {
  try {
    const data = await fetchApi({ ac: "list", pg: 1 });
    const classes = Array.isArray(data.class) ? data.class : classCache || [];
    const outClass = [];
    for (const c of classes) {
      const pid = Number(c.type_pid || 0);
      if (pid === 0 && !outClass.some((x) => x.type_id === text(c.type_id))) {
        outClass.push({ type_id: text(c.type_id), type_name: cleanHtml(c.type_name) });
      }
    }
    const finalClass = outClass.length ? outClass : DEFAULT_CLASSES;
    return { class: finalClass, list: (data.list || []).map(mapItem) };
  } catch (e) {
    OmniBox.log("error", `[4kcz] home 失败: ${e.message || e}`);
    return { class: DEFAULT_CLASSES, list: [] };
  }
}

async function category(params, context) {
  const typeId = text(params.type_id || params.tid || params.categoryId || "1");
  const page = Math.max(1, Number(params.page || 1) || 1);
  try {
    const data = await fetchApi({ ac: "videolist", t: typeId, pg: page });
    const list = (data.list || []).map(mapItem);
    const pagecount = Number(data.pagecount || page) || page;
    return { page, pagecount, total: Number(data.total || list.length) || list.length, list };
  } catch (e) {
    OmniBox.log("error", `[4kcz] category 失败: ${e.message || e}`);
    return { page, pagecount: page, total: 0, list: [] };
  }
}

async function detail(params, context) {
  const vodId = text(params.vod_id || params.videoId || params.id || "");
  if (!vodId) return { list: [] };
  try {
    const data = await fetchApi({ ac: "detail", ids: vodId });
    const list = (data.list || []).map(mapDetail).filter((x) => x.vod_id);
    return { list };
  } catch (e) {
    OmniBox.log("error", `[4kcz] detail 失败: ${e.message || e}`);
    return { list: [] };
  }
}

async function search(params, context) {
  const wd = text(params.wd || params.keyword || params.key || "");
  const page = Math.max(1, Number(params.page || 1) || 1);
  if (!wd) return { page, pagecount: page, total: 0, list: [] };
  try {
    const data = await fetchApi({ ac: "videolist", wd, pg: page });
    const list = (data.list || []).map(mapItem);
    const pagecount = Number(data.pagecount || 1) || 1;
    return { page, pagecount, total: Number(data.total || list.length) || list.length, list };
  } catch (e) {
    OmniBox.log("error", `[4kcz] search 失败: ${e.message || e}`);
    return { page, pagecount: 1, total: 0, list: [] };
  }
}

async function play(params, context) {
  const playId = text(params.play_id || params.playId || params.id || "");
  if (!playId) return { parse: 0, urls: [] };
  try {
    return {
      parse: 0,
      header: { "User-Agent": UA, Referer: "https://www.changzhang.tv/" },
      urls: [{ name: "播放", url: playId }],
    };
  } catch (e) {
    return { parse: 0, urls: [] };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
