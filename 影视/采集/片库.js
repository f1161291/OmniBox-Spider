// @name 片库
// @author OpenClaw Taizi
// @description 刮削：支持，弹幕：支持，CF盾绕过：支持（官方 pianku.online 线路直连 + qh_vid 会话）
// @dependencies: axios, cheerio
// @version 1.2.4
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/片库.js

/**
 * 片库 (pianku.online 官方新站线路)
 * 原 pianku.pro / pianku.info 已 403 CF Managed Challenge 且停止更新；
 * 官方发布页 https://pianku.online/ 给出的 4k*.pianku.online 主线路无 CF JS 盾，
 * 只需先建立 qh_vid 会话 Cookie 即可正常访问列表、搜索、详情与 /api/resolve。
 *
 * 环境变量：
 * - SITE_API / PIANKU_HOST：逗号分隔的自定义主站地址（默认使用官方 4k*.pianku.online）
 * - CATEGORY_BLOCKLIST：额外屏蔽的分类名（逗号分隔）
 * - PIANKU_CF_COOKIE：附加透传的 Cookie（可选）
 * - DANMU_API：弹幕服务地址（可选，仅在使用弹幕工具时透传元数据）
 */
const axios = require("axios");
const cheerio = require("cheerio");
let OmniBox = null;
try { OmniBox = require("omnibox_sdk"); } catch (_) { OmniBox = globalThis.OmniBox || null; }

const DEFAULT_BASES = [
  "https://4k.pianku.online",
  "https://4k01.pianku.online",
  "https://4k02.pianku.online",
  "https://4k03.pianku.online"
];
const envBases = String(process.env.SITE_API || process.env.PIANKU_HOST || "")
  .split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
const BASE_LIST = envBases.length ? envBases : DEFAULT_BASES;

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const EXTRA_COOKIE = process.env.PIANKU_CF_COOKIE || "";

const CATEGORIES = [
  { type_id: "1", type_name: "电影", kind: "电影" },
  { type_id: "2", type_name: "电视剧", kind: "电视剧" },
  { type_id: "3", type_name: "综艺", kind: "综艺" },
  { type_id: "4", type_name: "动漫", kind: "动漫" },
  { type_id: "30", type_name: "短剧", kind: "普通短剧" },
  { type_id: "5", type_name: "纪录片", kind: "纪录片" }
];
const DEFAULT_BLOCKED = ["情色", "伦理", "成人"];
const blockedSet = new Set([
  ...DEFAULT_BLOCKED.map((s) => s.toLowerCase()),
  ...String(process.env.CATEGORY_BLOCKLIST || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
]);
const VISIBLE_CATEGORIES = CATEGORIES.filter((c) => !blockedSet.has(c.type_name.toLowerCase()));

// 分类筛选（/show 支持 sort=updated|score|hot 等）
const FILTER_ORDER = [
  { key: "sort", name: "排序", values: [
    { n: "最新", v: "updated" },
    { n: "最热", v: "hits" },
    { n: "评分", v: "score" }
  ] }
];

function log(level, msg) {
  try {
    if (OmniBox && typeof OmniBox.log === "function") OmniBox.log(level, `[片库] ${msg}`);
    else if (level === "error") console.error(`[片库] ${msg}`);
  } catch (_) {}
}

// 每个 base 的会话 Cookie 缓存
const sessionCache = new Map(); // base -> { cookies: {name:val}, ts, base }

function cookieHeader(cookies) {
  return Object.entries(cookies || {}).map(([k, v]) => `${k}=${v}`).join("; ");
}

function absorbCookies(cookies, setCookieHeader) {
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : (setCookieHeader ? [setCookieHeader] : []);
  for (const sc of arr) {
    const first = String(sc).split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) {
      const k = first.slice(0, eq).trim();
      const v = first.slice(eq + 1).trim();
      if (k) cookies[k] = v;
    }
  }
}

function isBlockedHtml(text) {
  if (!text) return true;
  const t = String(text).slice(0, 8000);
  return t.includes("Just a moment") ||
    t.includes("安全验证 - 片库") ||
    t.includes("human-gate") ||
    t.includes("cf-chl-") ||
    t.includes("Attention Required! | Cloudflare");
}

async function rawRequest(base, pathOrUrl, referer, extraHeaders = {}) {
  const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : base + pathOrUrl;
  const entry = sessionCache.get(base) || { cookies: {}, ts: 0, base };
  const cookie = [cookieHeader(entry.cookies), EXTRA_COOKIE].filter(Boolean).join("; ");
  const headers = {
    "User-Agent": UA,
    "Accept": "text/html,application/json,application/xhtml+xml,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9",
    ...(cookie ? { Cookie: cookie } : {}),
    ...(referer ? { Referer: referer } : {}),
    ...extraHeaders
  };
  const res = await axios.get(url, {
    headers,
    timeout: 15000,
    maxRedirects: 5,
    validateStatus: () => true,
    responseType: "text"
  });
  absorbCookies(entry.cookies, res.headers["set-cookie"]);
  sessionCache.set(base, entry);
  return res;
}

async function ensureSession(base, force = false) {
  const cached = sessionCache.get(base);
  if (!force && cached && cached.ts && Date.now() - cached.ts < 25 * 60 * 1000 && Object.keys(cached.cookies).length) {
    return true;
  }
  try {
    const r = await rawRequest(base, "/");
    const ok = r.status === 200 && !isBlockedHtml(r.data);
    if (ok) {
      const cur = sessionCache.get(base) || { cookies: {}, base };
      cur.ts = Date.now();
      sessionCache.set(base, cur);
      return true;
    }
    log("warn", `会话初始化未通过: ${base} status=${r.status}`);
  } catch (e) {
    log("warn", `会话初始化失败: ${base} ${e.message}`);
  }
  return false;
}

async function fetchPage(pathOrUrl, refererPath = "/") {
  const errors = [];
  for (const base of BASE_LIST) {
    try {
      await ensureSession(base);
      const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : base + pathOrUrl;
      const referer = refererPath ? (/^https?:\/\//i.test(refererPath) ? refererPath : base + refererPath) : undefined;
      let r = await rawRequest(base, url, referer);
      if (r.status === 403 || r.status === 503 || isBlockedHtml(r.data)) {
        // Cookie 可能过期或被重置，强制刷新会话重试一次
        await ensureSession(base, true);
        r = await rawRequest(base, url, referer);
      }
      if (r.status === 200 && !isBlockedHtml(r.data)) return { base, url, data: r.data };
      errors.push(`${base}:${r.status}`);
    } catch (e) {
      errors.push(`${base}:${e.message}`);
    }
  }
  throw new Error("片库请求失败: " + errors.join(", "));
}

function absUrl(base, src) {
  if (!src) return "";
  const s = String(src).trim();
  if (!s) return "";
  try { return new URL(s, base).href; } catch (_) { return ""; }
}

function parseCards(html, base) {
  const $ = cheerio.load(html);
  const out = [];
  const seen = new Set();
  $(".vod-item").each((_, el) => {
    const $el = $(el);
    const $a = $el.find("a[href*='/work/']").first();
    const href = $a.attr("href") || "";
    const m = href.match(/\/work\/(\d+)/);
    if (!m) return;
    const id = m[1];
    if (seen.has(id)) return;
    seen.add(id);
    const title = ($a.attr("title") || $el.find("h4.title").first().text() || "").trim();
    if (!title) return;
    const $img = $el.find("img").first();
    const pic = absUrl(base, $img.attr("src") || $img.attr("data-src") || "");
    const remarks = ($el.find(".remarks").first().text() || "").trim();
    const sub = ($el.find(".subtitle").first().text() || "").trim();
    const yearM = sub.match(/(19|20)\d{2}/);
    const typeGuess = sub.split("/")[0].trim();
    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic,
      vod_remarks: remarks || undefined,
      vod_year: yearM ? yearM[0] : "",
      type_name: typeGuess || undefined
    });
  });
  // 详情页底部也有相关推荐 .vod-item，但只在列表页调用；保持干净
  return out;
}

function cleanEpLabel(label, idx) {
  const s = String(label || "").replace(/（[^）]*）/g, "").replace(/\s+/g, "").trim();
  return s || `第${idx + 1}集`;
}

function expandEpRuns(epRuns, count) {
  const labels = [];
  for (const item of (Array.isArray(epRuns) ? epRuns : [])) {
    if (Array.isArray(item)) {
      // 形如 ["第", 1, 36, "集"] 的区间描述
      const start = Number(item[1]);
      const end = Number(item[2]);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start < 2000) {
        for (let i = start; i <= end; i++) labels.push(`${item[0] || "第"}${i}${item[3] || "集"}`);
      }
    } else if (item !== null && item !== undefined && typeof item !== "object") {
      labels.push(String(item));
    }
  }
  const n = count > 0 ? count : labels.length;
  const out = [];
  for (let i = 0; i < n; i++) out.push(cleanEpLabel(labels[i], i));
  return out;
}

function isDirectMedia(u) {
  if (!u || typeof u !== "string") return false;
  const clean = u.split("?")[0].toLowerCase();
  return /\.(m3u8|mp4|mkv|flv|mov|ts)$/.test(clean) || u.includes(".m3u8?") || u.includes("/m3u8");
}

function unwrapM3u8(candidate) {
  if (!candidate || typeof candidate !== "string") return "";
  if (isDirectMedia(candidate)) return candidate;
  try {
    const u = new URL(candidate);
    const inner = u.searchParams.get("url") || u.searchParams.get("playurl");
    if (inner) {
      const decoded = decodeURIComponent(inner);
      if (isDirectMedia(decoded)) return decoded;
      if (/^https?:\/\//i.test(decoded) && decoded !== candidate) return unwrapM3u8(decoded);
    }
  } catch (_) {}
  return "";
}

function linePriority(l) {
  // 优先采集站 m3u8 直链线路（jlm3u8 > mjzy > 其它非官方 iframe_parse > jlplayer）
  const p = String(l.player || "").toLowerCase();
  if (p === "jlm3u8") return 0;
  if (p === "mjzy") return 1;
  if (l.mode === "iframe_parse" && !l.official) return 2;
  if (p === "jlplayer" || l.mode === "iframe_embed") return 4;
  return 3;
}

async function getPlayBoot(base, workId, lineId, epIdx) {
  const pageUrl = `${base}/play/${workId}`;
  const r = await rawRequest(base, pageUrl, `${base}/work/${workId}`);
  if (r.status !== 200) throw new Error(`play 页面状态 ${r.status}`);
  const $ = cheerio.load(r.data);
  const raw = $("script#playBootData").text();
  if (!raw) throw new Error("缺少 playBootData");
  return { boot: JSON.parse(raw), pageUrl };
}

async function resolveOne(base, workId, line, epIdx, pageUrl, lxScope) {
  const ref = pageUrl || `${base}/play/${workId}`;
  const api = `${base}/api/resolve?w=${encodeURIComponent(workId)}&line=${encodeURIComponent(line.line_id)}&ep=${epIdx}&pidx=0`;
  const r = await rawRequest(base, api, ref, { "X-QH-Playback": lxScope || "" });
  if (r.status !== 200) return "";
  let j = r.data;
  if (typeof j === "string") { try { j = JSON.parse(j); } catch (_) { return ""; } }
  if (!j || j.error) return "";
  return unwrapM3u8(j.raw_url) || unwrapM3u8(j.play_url) || "";
}

// ==================== 五方法 ====================
async function home() {
  try {
    const { base, data } = await fetchPage("/");
    const list = parseCards(data, base);
    return {
      list,
      class: VISIBLE_CATEGORIES.map(({ type_id, type_name }) => ({ type_id, type_name })),
      filters: Object.fromEntries(VISIBLE_CATEGORIES.map((c) => [c.type_id, FILTER_ORDER]))
    };
  } catch (e) {
    log("error", `home 失败: ${e.message}`);
    return { list: [], class: VISIBLE_CATEGORIES.map(({ type_id, type_name }) => ({ type_id, type_name })), filters: {} };
  }
}

function resolveKind(typeId) {
  const s = String(typeId || "1");
  const found = CATEGORIES.find((c) => c.type_id === s) || CATEGORIES.find((c) => c.kind === s || c.type_name === s);
  if (found) return found.kind;
  return s;
}

async function category(params = {}) {
  const pg = Math.max(1, parseInt(params.page || 1, 10) || 1);
  const tid = params.type_id !== undefined ? params.type_id : (params.tid !== undefined ? params.tid : (params.id || "1"));
  const kind = resolveKind(tid);
  const sort = params.sort || (params.extend && params.extend.sort) || "updated";
  try {
    const qs = `kind=${encodeURIComponent(kind)}&page=${pg}&sort=${encodeURIComponent(sort)}`;
    const { base, data } = await fetchPage(`/show?${qs}`, `/show?kind=${encodeURIComponent(kind)}`);
    const list = parseCards(data, base);
    return {
      list,
      page: pg,
      pagecount: list.length >= 10 ? pg + 1 : pg,
      filters: { [String(tid)]: FILTER_ORDER }
    };
  } catch (e) {
    log("error", `category 失败: ${e.message}`);
    return { list: [], page: pg, pagecount: pg };
  }
}

async function search(params = {}) {
  const kw = String(params.keyword || params.wd || params.q || "").trim();
  const pg = Math.max(1, parseInt(params.page || 1, 10) || 1);
  if (!kw) return { list: [], page: pg, pagecount: 1, total: 0 };
  try {
    const { base, data } = await fetchPage(`/search?q=${encodeURIComponent(kw)}`);
    const list = parseCards(data, base);
    return { list, page: pg, pagecount: pg, total: list.length };
  } catch (e) {
    log("error", `search 失败: ${e.message}`);
    return { list: [], page: pg, pagecount: 1, total: 0 };
  }
}

async function detail(params = {}) {
  const id = String(params.videoId || params.vod_id || params.id || "").trim().split("/").pop();
  if (!id) return { list: [] };
  try {
    const { base, data } = await fetchPage(`/work/${encodeURIComponent(id)}`);
    const $ = cheerio.load(data);
    let fav = {};
    const favRaw = $("script#pkFavData").text();
    if (favRaw) { try { fav = JSON.parse(favRaw); } catch (_) {} }

    const titleText = $(".detail-title").first().text() || $("h1").first().text() || $("title").first().text() || fav.title || "";
    const vodName = String(fav.title || titleText).replace(/[-－]\s*片库.*$/i, "").replace(/\(\d{4}\)\s*$/, "").trim();
    const pic = (() => {
      const $img = $(".detail-poster img").first();
      return absUrl(base, $img.attr("src") || $img.attr("data-src") || fav.cover_url || "");
    })();
    const spans = $(".detail-meta span").map((_, el) => $(el).text().trim()).get();
    const pick = (label) => { const line = spans.find((t) => t.indexOf(label) === 0); return line ? line.replace(label, "").trim() : ""; };
    const yearStr = pick("年份：") || pick("年份:");
    const areaStr = pick("地区：") || pick("地区:");
    const dirStr = pick("导演：") || pick("导演:");
    const actStr = pick("主演：") || pick("主演:");
    const kindStr = pick("分类：") || pick("分类:");
    const content = $(".detail-desc p").first().text().trim() || $(".detail-desc").first().text().replace(/^剧情简介/, "").trim();
    const remarks = ($(".detail-remarks").first().text() || fav.remarks || "").trim();

    // 拉播放页获取线路信息
    const { boot } = await getPlayBoot(base, id);
    const workLines = (boot.lines || []).slice().sort((a, b) => linePriority(a) - linePriority(b));
    const froms = [];
    const urls = [];
    for (const line of workLines) {
      const cnt = Number(line.episode_count) || 0;
      if (!cnt && !(line.ep_runs || []).length) continue;
      // 排除纯官方平台外链且无法直出的线路？保留在前面排序后若全为官方也可用 parse 兜底，
      // 但优先保留所有能枚举的线路，把直链线路放在最前。
      const labels = expandEpRuns(line.ep_runs, cnt);
      const eps = labels.map((name, i) => `${name}$${id}/${line.line_id}/${i}`);
      if (eps.length) {
        froms.push(`${line.label || "线路" + line.line_id}`);
        urls.push(eps.join("#"));
      }
    }

    const vod = {
      vod_id: id,
      vod_name: vodName || String(id),
      vod_pic: pic,
      vod_year: yearStr || (fav.year ? String(fav.year) : ""),
      vod_area: areaStr,
      type_name: kindStr || fav.kind || "",
      vod_director: dirStr,
      vod_actor: actStr,
      vod_content: content,
      vod_remarks: remarks,
      vod_play_from: froms.join("$$$"),
      vod_play_url: urls.join("$$$"),
      vod_play_sources: froms.map((nm, i) => ({
        name: nm,
        episodes: urls[i].split("#").filter(Boolean).map((u) => {
          const idx = u.indexOf("$");
          return { name: idx > 0 ? u.slice(0, idx) : u, playId: idx > 0 ? u.slice(idx + 1) : u };
        })
      }))
    };
    return { list: [vod] };
  } catch (e) {
    log("error", `detail 失败 (${id}): ${e.message}`);
    return { list: [] };
  }
}

async function play(params = {}) {
  const playId = String(params.playId || params.id || "").trim();
  const parts = playId.split("/");
  const workId = parts.length >= 3 ? parts[parts.length - 3] : parts[0];
  const lineId = parts.length >= 3 ? parts[parts.length - 2] : undefined;
  const epIdx = parts.length >= 3 ? Math.max(0, parseInt(parts[parts.length - 1], 10) || 0) : 0;
  const headers = { "User-Agent": UA };

  for (const base of BASE_LIST) {
    try {
      await ensureSession(base);
      const { boot, pageUrl } = await getPlayBoot(base, workId, lineId, epIdx);
      const scope = boot.lx_scope || "";
      const all = (boot.lines || []).slice().sort((a, b) => linePriority(a) - linePriority(b));
      const candidates = [];
      if (lineId !== undefined) {
        const chosen = all.find((l) => String(l.line_id) === String(lineId));
        if (chosen) candidates.push(chosen);
      }
      for (const l of all) {
        if (linePriority(l) >= 4) continue; // 排除纯 iframe embed 壳
        if (!candidates.includes(l)) candidates.push(l);
      }
      if (!candidates.length) {
        for (const l of all) if (!candidates.includes(l)) candidates.push(l);
      }

      for (const line of candidates.slice(0, 5)) {
        try {
          const u = await resolveOne(base, workId, line, epIdx, pageUrl, scope);
          if (u) {
            log("info", `play ${workId}/${line.line_id}/${epIdx} 直链获取成功`);
            return {
              urls: [{ name: line.label || line.player || "片库", url: u }],
              url: u,
              parse: 0,
              header: /\.m3u8(?:$|\?)/i.test(u) ? {} : { "User-Agent": UA, Referer: base + "/" }
            };
          }
        } catch (_) {}
      }
      // 所有线路均只给解析 iframe 时兜底返回首个可播放页（交由播放器/嗅探处理）
      if (all.length) {
        const chosen = candidates[0];
        const u = await resolveOne(base, workId, chosen, epIdx, pageUrl, scope).catch(() => "");
        if (u) return { urls: [{ name: chosen.label || "线路", url: u }], parse: 0, header: { "User-Agent": UA } };
      }
    } catch (e) {
      log("warn", `play 尝试线路失败 ${base}: ${e.message}`);
    }
  }
  return { urls: [{ name: "解析失败", url: BASE_LIST[0] + "/play/" + workId }], parse: 1, header: { "User-Agent": UA } };
}

module.exports = { home, category, search, detail, play };

const runner = require("spider_runner");
runner.run(module.exports);
