/**
 * @name 搜剧AI
 * @version 1.0.1
 * @description OmniBox Spider for bpzhe.com（搜剧AI，React SPA /v1 JSON API）；手工实现站点 HMAC-SHA256 请求签名（x-ai-movie-timestamp/nonce/signature，覆盖 method+path+query+ts+nonce）；home/category/search 走 /v1/browse/catalog（分类参数 kind、搜索参数 q），detail 走 /v1/catalog/{id} 分页取全量 token 分集并抽样探测可用线路，play 走 /v1/playback/resolve/{token} 按线路名取 m3u8 直链 parse:0；自动跳过等级锁 resolve_ticket 线路、展开 master m3u8 到媒体列表，全线路被锁时回落播放页 parse:1
 */
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/搜剧AI.js

const OmniBox = (function () { try { return require('omnibox_sdk'); } catch (_) { return { log(l, m) { try { process.stderr.write("[" + l + "] " + m + "\n"); } catch (_) { } } }; } })();
const runner = (function () { try { return require('spider_runner'); } catch (_) { return { run() { } }; } })();

const crypto = require('crypto');

const SITE = "https://www.bpzhe.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

// 站点请求签名常量（取自前端 movie-card-runtime chunk 的 yc() 函数）
const SIGN_KEY = "f39d73aa7a6426203cdee1ef17b31d3b7ea8c23f4c59c62a3a8aa0f39ee5e79d";
const CLIENT_NAME = "movie-search-frontend";
const CLIENT_VERSION = "1.0.0";
const BUILD_VERSION = "20261129T152149Z-0bd847a53fa2-0bd847a53fa2";
const PROTOCOL_VERSION = "2026-07-05.library-v2.playback-v1";

const PAGE_SIZE = 20;
const EPISODE_LIMIT = 500;

// 全局日志规则：主链路必须调用 OmniBox.log（终端调试面板只采集它）；同时写 stderr 供本地诊断。绝不写 stdout。
function log(level, msg) {
  const line = "[搜剧AI][" + level + "] " + msg;
  try { process.stderr.write(line + "\n"); } catch (_) { }
  try { Promise.resolve(OmniBox.log(level, line)).catch(function () { }); } catch (_) { }
}

function b64(s) { return Buffer.from(String(s), "utf8").toString("base64"); }
function unb64(s) { try { return Buffer.from(String(s), "base64").toString("utf8"); } catch (_) { return ""; } }

function safeJson(text) { try { return JSON.parse(text); } catch (_) { return null; } }

// ===== 签名与请求 =====
function signedHeaders(path) {
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(16).toString('hex');
  const message = "GET\n" + path + "\n" + ts + "\n" + nonce;
  const signature = crypto.createHmac('sha256', SIGN_KEY).update(message, 'utf8').digest('hex');
  return {
    "Accept": "application/json",
    "User-Agent": UA,
    "Referer": SITE + "/",
    "x-ai-movie-timestamp": ts,
    "x-ai-movie-nonce": nonce,
    "x-ai-movie-signature": signature,
    "x-ai-movie-client-name": CLIENT_NAME,
    "x-ai-movie-client-version": CLIENT_VERSION,
    "x-ai-movie-build-version": BUILD_VERSION,
    "x-ai-movie-protocol-version": PROTOCOL_VERSION,
    "x-ai-movie-site-host": SITE
  };
}

function buildPath(path, params) {
  if (!params) return path;
  const parts = [];
  Object.keys(params).forEach(function (k) {
    const v = params[k];
    if (v === undefined || v === null || v === "") return;
    parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(v)));
  });
  return parts.length ? path + "?" + parts.join("&") : path;
}

// 兼容两种签名口径：签名覆盖 path+query（站点实际做法）。失败时回落不带签名的裸请求以便观察。
async function apiGet(path, params, label) {
  const full = buildPath(path, params);
  const headers = signedHeaders(full);
  const url = SITE + full;
  let res;
  try {
    res = await OmniBox.request(url, { method: "GET", headers: headers });
  } catch (e) {
    log("error", (label || path) + " 请求异常 " + (e && e.message ? e.message : e));
    return null;
  }
  const status = res && (res.statusCode || res.status);
  const body = res && res.body;
  if (status !== 200) {
    log("error", (label || path) + " HTTP " + status + " " + String(body || "").slice(0, 160));
    return null;
  }
  const json = safeJson(body);
  if (!json) {
    log("error", (label || path) + " JSON 解析失败 " + String(body || "").slice(0, 160));
    return null;
  }
  return json;
}

// ===== 字段映射 =====
function pickPoster(card) {
  const p = card && card.poster_url;
  if (p && typeof p === "string" && p.indexOf("http") === 0) return p;
  return "";
}

function toVodItem(card) {
  return {
    vod_id: String(card.id || ""),
    vod_name: String(card.title || ""),
    vod_pic: pickPoster(card),
    vod_remarks: String(card.remarks || ""),
    type_name: String(card.content_kind || "")
  };
}

function cardsToItems(cards) {
  const out = [];
  const seen = {};
  (cards || []).forEach(function (c) {
    if (!c || !c.id || seen[c.id]) return;
    seen[c.id] = 1;
    out.push(toVodItem(c));
  });
  return out;
}

// ===== 分类常量 =====
const KINDS = [
  { type_id: "recommend", type_name: "AI找剧" },
  { type_id: "updates", type_name: "最近更新" },
  { type_id: "movie", type_name: "电影" },
  { type_id: "series", type_name: "电视剧" },
  { type_id: "anime", type_name: "动漫" },
  { type_id: "variety", type_name: "综艺" },
  { type_id: "short_drama", type_name: "短剧" }
];

const REAL_KINDS = ["movie", "series", "anime", "variety", "short_drama"];

// 兜底筛选（bootstrap 拉取失败时使用）
const FALLBACK_FILTERS = [
  { key: "genre", name: "分类", value: [{ name: "全部", value: "" }] },
  { key: "area", name: "地区", value: [
    { name: "全部", value: "" }, { name: "大陆", value: "中国大陆" }, { name: "香港", value: "中国香港" },
    { name: "台湾", value: "中国台湾" }, { name: "日本", value: "日本" }, { name: "韩国", value: "韩国" },
    { name: "欧美", value: "欧美" }
  ] },
  { key: "year", name: "年份", value: [
    { name: "全部", value: "" }, { name: "2026", value: "2026" }, { name: "2025", value: "2025" },
    { name: "2024", value: "2024" }, { name: "2023", value: "2023" }
  ] },
  { key: "sort", name: "排序", value: [
    { name: "最热", value: "heat_desc" }, { name: "最新", value: "updated_desc" }
  ] }
];

let bootstrapCache = { at: 0, data: null };

async function getBootstrap() {
  const now = Date.now();
  if (bootstrapCache.data && now - bootstrapCache.at < 10 * 60 * 1000) return bootstrapCache.data;
  const json = await apiGet("/v1/runtime/bootstrap", null, "bootstrap");
  if (!json) return bootstrapCache.data || null;
  bootstrapCache = { at: now, data: json };
  return json;
}

// 由 bootstrap 的 catalog_ui.catalogs 生成 filters
async function buildFilters(kind) {
  const boot = await getBootstrap();
  const catalogs = boot && boot.catalog_ui && boot.catalog_ui.catalogs;
  if (!Array.isArray(catalogs)) return FALLBACK_FILTERS;
  const cat = catalogs.filter(function (c) { return c && c.kind === kind; })[0];
  if (!cat || !Array.isArray(cat.rows)) return FALLBACK_FILTERS;

  const out = [];
  cat.rows.forEach(function (row) {
    if (!row || !row.key || !Array.isArray(row.options)) return;
    const opts = [{ name: "全部", value: "" }];
    row.options.forEach(function (o) {
      if (!o || !o.enabled === false) return;
      const params = o.params || {};
      // year 行的 params 可能是 year / year_lte / year_gte，统一取第一个值
      const pk = Object.keys(params)[0];
      const pv = pk ? params[pk] : o.key;
      if (pk === "year_lte" || pk === "year_gte") {
        // 区间型年份单独用组合值表达，这里只保留可直接用的单值年份
        return;
      }
      opts.push({ name: String(o.label || o.key), value: String(pv || "") });
    });
    if (opts.length > 1) out.push({ key: row.key, name: row.label || row.key, value: opts });
  });
  return out.length ? out : FALLBACK_FILTERS;
}

function normalizeFilters(params) {
  let raw = params && (params.filters || params.extend || params.ext);
  if (!raw) return {};
  if (typeof raw === "string") {
    const parsed = safeJson(raw);
    if (parsed && typeof parsed === "object") raw = parsed;
    else return {};
  }
  if (typeof raw !== "object") return {};
  const allowed = ["genre", "area", "language", "year", "year_gte", "year_lte", "status", "orientation", "sort"];
  const out = {};
  allowed.forEach(function (k) {
    const v = raw[k];
    if (v === undefined || v === null || v === "") return;
    out[k] = String(v);
  });
  return out;
}

// ===== home =====
async function home(params, context) {
  log("info", "home 入口 params=" + JSON.stringify(params || {}));
  const classList = KINDS.map(function (k) { return { type_id: k.type_id, type_name: k.type_name }; });
  const filterMap = {};
  filterMap["recommend"] = [];
  filterMap["updates"] = [{ key: "sort", name: "排序", value: [{ name: "最新", value: "updated_desc" }, { name: "最热", value: "heat_desc" }] }];
  for (const k of REAL_KINDS) {
    filterMap[k] = await buildFilters(k);
  }

  // 推荐位：五个真实分类各取一页，轮转交错
  const buckets = [];
  const results = await Promise.all(REAL_KINDS.map(function (kind) {
    return apiGet("/v1/browse/catalog", { kind: kind, sort: "heat_desc", page: 1, limit: PAGE_SIZE }, "home/" + kind);
  }));
  results.forEach(function (j) {
    if (j && Array.isArray(j.cards)) buckets.push(cardsToItems(j.cards));
  });
  const list = [];
  const seen = {};
  let idx = 0;
  let added = true;
  while (added && list.length < 30) {
    added = false;
    for (const b of buckets) {
      const it = b[idx];
      if (!it) continue;
      added = true;
      if (seen[it.vod_id]) continue;
      seen[it.vod_id] = 1;
      list.push(it);
      if (list.length >= 30) break;
    }
    idx += 1;
  }

  log("info", "home 返回 class=" + classList.length + " list=" + list.length + " 来源分类=" + buckets.length);
  return { class: classList, filters: filterMap, list: list };
}

// ===== category =====
async function category(params, context) {
  const typeId = String((params && (params.type_id || params.categoryId || params.category_id)) || "recommend");
  const page = Math.max(1, parseInt((params && (params.page || params.pg)) || "1", 10) || 1);
  const extra = normalizeFilters(params);
  log("info", "category 入口 type_id=" + typeId + " page=" + page + " filters=" + JSON.stringify(extra));

  // 聚合/更新：跨多个 kind 轮转
  if (typeId === "recommend" || typeId === "updates") {
    const sort = extra.sort || (typeId === "updates" ? "updated_desc" : "heat_desc");
    const results = await Promise.all(REAL_KINDS.map(function (kind) {
      return apiGet("/v1/browse/catalog", { kind: kind, sort: sort, page: page, limit: PAGE_SIZE }, "category/" + kind);
    }));
    const buckets = [];
    let hasMore = false;
    results.forEach(function (j) {
      if (!j) return;
      if (j.pagination && j.pagination.has_more) hasMore = true;
      if (Array.isArray(j.cards)) buckets.push(cardsToItems(j.cards));
    });
    const list = [];
    const seen = {};
    let idx = 0;
    let added = true;
    while (added) {
      added = false;
      for (const b of buckets) {
        const it = b[idx];
        if (!it) continue;
        added = true;
        if (seen[it.vod_id]) continue;
        seen[it.vod_id] = 1;
        list.push(it);
      }
      idx += 1;
    }
    log("info", "category 聚合返回 type=" + typeId + " list=" + list.length + " hasMore=" + hasMore);
    return { page: page, pagecount: hasMore ? page + 1 : page, list: list };
  }

  const kind = REAL_KINDS.indexOf(typeId) >= 0 ? typeId : "movie";
  const query = Object.assign({ kind: kind, page: page, limit: PAGE_SIZE }, extra);
  if (!query.sort) query.sort = "heat_desc";
  const json = await apiGet("/v1/browse/catalog", query, "category/" + kind);
  if (!json) {
    log("warn", "category 请求失败，返回空");
    return { page: page, pagecount: page, list: [] };
  }
  const pag = json.pagination || {};
  const list = cardsToItems(json.cards);
  const hasMore = !!pag.has_more;
  log("info", "category 返回 kind=" + kind + " list=" + list.length + " total=" + pag.total + " hasMore=" + hasMore);
  return { page: page, pagecount: hasMore ? page + 1 : page, list: list };
}

// ===== search =====
async function search(params, context) {
  const keyword = String((params && (params.keyword || params.wd || params.q)) || "").trim();
  const page = Math.max(1, parseInt((params && (params.page || params.pg)) || "1", 10) || 1);
  log("info", "search 入口 keyword=" + keyword + " page=" + page);
  if (!keyword) return { page: 1, pagecount: 1, list: [] };

  const json = await apiGet("/v1/browse/catalog", { q: keyword, page: page, limit: PAGE_SIZE }, "search");
  if (!json) {
    log("warn", "search 请求失败，返回空");
    return { page: page, pagecount: page, list: [] };
  }
  const list = cardsToItems(json.cards);
  const pag = json.pagination || {};
  const hasMore = !!pag.has_more;
  log("info", "search 返回 keyword=" + keyword + " list=" + list.length + " total=" + pag.total + " hasMore=" + hasMore);
  return { page: page, pagecount: hasMore ? page + 1 : page, list: list };
}

// ===== 线路判定 =====
// 只有 url 是 http(s) 直链、且不是 resolve_ticket（需登录/等级）、不是站内 player 中转的线路才能直连播放。
function usableLine(lo) {
  if (!lo) return false;
  if (!lo.url || typeof lo.url !== "string") return false;
  if (!/^https?:\/\//i.test(lo.url)) return false;
  if (lo.url_kind === "resolve_ticket" || lo.resolve_required) return false;
  if (lo.url.indexOf("/__react-player-target") >= 0) return false;
  return true;
}

// 分页把全部分集拉齐（服务端 episode_limit 上限 500，超出要 episode_offset 翻页）
async function fetchAllEpisodes(vid) {
  const all = [];
  let offset = 0;
  for (let guard = 0; guard < 60; guard++) {
    const path = "/v1/catalog/" + encodeURIComponent(vid);
    const json = await apiGet(path, { episodes: "window", episode_limit: EPISODE_LIMIT, episode_offset: offset }, "detail/ep" + offset);
    if (!json) break;
    if (!guard) {
      // 首次顺带把详情主体带回去
      var meta = json;
    }
    const eps = Array.isArray(json.episodes) ? json.episodes : [];
    eps.forEach(function (e) { all.push(e); });
    const pg = json.episode_pagination || {};
    if (!pg.has_more || !eps.length) break;
    const next = typeof pg.next_offset === "number" ? pg.next_offset : offset + eps.length;
    if (next <= offset) break;
    offset = next;
  }
  return { meta: meta || null, episodes: all };
}

// 挑若干集探测线路（某些剧整条线路是等级锁 resolve_ticket，需换集/换位置才能凑出可用线路）
function sampleEpisodes(episodes, count) {
  const withToken = episodes.filter(function (e) { return e && e.token; });
  if (!withToken.length) return [];
  const n = withToken.length;
  const idxs = [];
  const want = Math.min(count || 5, n);
  if (want === 1) return [withToken[0]];
  for (let i = 0; i < want; i++) {
    const pos = Math.floor((i * (n - 1)) / (want - 1));
    if (idxs.indexOf(pos) < 0) idxs.push(pos);
  }
  return idxs.map(function (p) { return withToken[p]; });
}

async function probeLines(episodes, maxProbe) {
  const labels = [];
  const picks = sampleEpisodes(episodes, maxProbe || 5);
  for (const ep of picks) {
    const resolved = await apiGet("/v1/playback/resolve/" + encodeURIComponent(ep.token), null, "detail/resolve");
    const list = resolved && Array.isArray(resolved.line_options) ? resolved.line_options : [];
    const usable = list.filter(usableLine);
    usable.forEach(function (lo) {
      const label = String(lo.label || lo.display_label || "线路");
      if (labels.indexOf(label) < 0) labels.push(label);
    });
    if (labels.length >= 3) break;
  }
  return labels;
}

// ===== detail =====
// 线路：探测分集拿到可用 line_options，按 label 生成多条播放源；
// 每条分集的 playId 带该集的 token + 线路 label + 详情 id，play 时再 resolve 该 token 选同名线路。
async function detail(params, context) {
  const vid = String((params && (params.videoId || params.id || params.vod_id)) || "").trim();
  log("info", "detail 入口 videoId=" + vid.slice(0, 40));
  if (!vid) return { list: [] };

  const got = await fetchAllEpisodes(vid);
  const json = got.meta;
  if (!json) {
    log("error", "detail 拉取失败 videoId=" + vid.slice(0, 40));
    return { list: [] };
  }

  const episodes = got.episodes;
  log("info", "detail 拿到 标题=" + json.title + " 分集=" + episodes.length + " 总集数=" + json.episode_count);

  const lineLabels = await probeLines(episodes, 5);
  log("info", "detail 可用线路=" + JSON.stringify(lineLabels));

  const useLabels = lineLabels.length ? lineLabels : ["直连"];
  const sources = [];
  useLabels.forEach(function (label) {
    const eps = [];
    episodes.forEach(function (e, i) {
      if (!e) return;
      const name = String(e.title || e.display_name || ("第" + (i + 1) + "集"));
      if (!e.token) {
        eps.push({ name: name, playId: "" });
        return;
      }
      eps.push({ name: name, playId: b64(JSON.stringify({ t: e.token, l: label, v: vid })) });
    });
    if (eps.length) sources.push({ name: String(label), episodes: eps });
  });

  const vod = {
    vod_id: vid,
    vod_name: String(json.title || ""),
    vod_pic: pickPoster(json),
    vod_content: String(json.description || ""),
    vod_year: String(json.year || ""),
    vod_area: String(json.area || ""),
    vod_lang: String(json.language || ""),
    vod_remarks: String(json.remarks || json.episode_progress_text || ""),
    vod_actor: Array.isArray(json.actors) ? json.actors.join(",") : "",
    vod_director: Array.isArray(json.directors) ? json.directors.join(",") : "",
    type_name: String(json.content_kind || ""),
    vod_play_sources: sources
  };

  // 宿主 Go 端要求分集名为 string，统一归一化
  try {
    sources.forEach(function (s) {
      s.name = String(s.name || "");
      (s.episodes || []).forEach(function (ep) {
        ep.name = String(ep.name || "");
        ep.playId = ep.playId === undefined || ep.playId === null ? "" : String(ep.playId);
      });
    });
    ["vod_name", "vod_pic", "vod_content", "vod_year", "vod_area", "vod_lang", "vod_remarks", "vod_actor", "vod_director", "type_name"].forEach(function (k) {
      vod[k] = vod[k] === undefined || vod[k] === null ? "" : String(vod[k]);
    });
  } catch (e) {
    log("error", "detail 字段归一化失败 " + (e && e.message ? e.message : e));
  }

  log("info", "detail 返回 线路=" + sources.length + " 首线路分集=" + (sources[0] ? sources[0].episodes.length : 0));
  return { list: [vod] };
}

// ===== play =====
async function play(params, context) {
  const raw = String((params && (params.playId || params.play_id || params.flag)) || "").trim();
  const flag = String((params && params.flag) || "搜剧AI");
  log("info", "play 入口 playId长度=" + raw.length + " flag=" + flag);

  const meta = safeJson(unb64(raw));
  if (!meta || !meta.t) {
    log("error", "play playId 解析失败");
    return { urls: [], flag: flag, header: { "User-Agent": UA }, parse: 0 };
  }

  const json = await apiGet("/v1/playback/resolve/" + encodeURIComponent(meta.t), null, "play/resolve");
  if (!json || !Array.isArray(json.line_options)) {
    log("error", "play resolve 失败，无线路");
    return { urls: [], flag: flag, header: { "User-Agent": UA }, parse: 0 };
  }

  const usable = json.line_options.filter(usableLine);
  log("info", "play resolve 线路总数=" + json.line_options.length + " 可用直链=" + usable.length + " 期望线路=" + meta.l);

  // 该集可用线路为空时，退回同一部剧的其它集再试（首集常被等级锁线路占位）
  if (!usable.length) {
    const fallbackTokens = [];
    [json.previous_episode_token, json.next_episode_token, json.current_episode && json.current_episode.next_episode_token].forEach(function (t) {
      if (t && fallbackTokens.indexOf(t) < 0) fallbackTokens.push(t);
    });
    for (const t of fallbackTokens) {
      const alt = await apiGet("/v1/playback/resolve/" + encodeURIComponent(t), null, "play/resolve/alt");
      const altUsable = alt && Array.isArray(alt.line_options) ? alt.line_options.filter(usableLine) : [];
      if (altUsable.length) {
        log("info", "play 当前集无可用线路，改用相邻集线路 " + altUsable.length + " 条");
        json.line_options = altUsable;
        break;
      }
    }
  }

  const finalUsable = json.line_options.filter(usableLine);
  if (!finalUsable.length) {
    // 全站线路都是 resolve_ticket（站点等级锁，required_level:20）时，退回播放页交给宿主嗅探
    const pageUrl = meta.v
      ? SITE + "/player/" + encodeURIComponent(meta.v)
      : SITE + "/";
    log("warn", "play 无可用直链线路（等级锁），回落播放页嗅探 " + pageUrl);
    return { urls: [{ name: "网页播放", url: pageUrl }], flag: flag, header: { "User-Agent": UA, "Referer": SITE + "/" }, parse: 1 };
  }

  // 优先命中 detail 时那条线路名
  let chosen = finalUsable.filter(function (lo) { return String(lo.label) === String(meta.l); })[0];
  if (!chosen) chosen = finalUsable[0];

  const urls = [{ name: String(chosen.label || flag), url: chosen.url }];
  // 其余线路作为备选
  finalUsable.forEach(function (lo) {
    if (lo === chosen) return;
    if (!lo.url || lo.url === chosen.url) return;
    urls.push({ name: String(lo.label || "线路"), url: lo.url });
  });

  // master m3u8（只有 #EXT-X-STREAM-INF）跟到真正的媒体列表，避免宿主不跟随子列表
  const mediaHeader = { "User-Agent": UA };
  const expandCount = Math.min(urls.length, 3);
  for (let i = 0; i < expandCount; i++) {
    urls[i].url = await expandMaster(urls[i].url, mediaHeader, 0);
  }

  log("info", "play 返回 urls=" + urls.length + " 主线路=" + urls[0].name + " url=" + urls[0].url.slice(0, 90));
  return { urls: urls, flag: flag, header: { "User-Agent": UA }, parse: 0 };
}

// 很多源给的是 master m3u8（只有 #EXT-X-STREAM-INF + 子列表相对路径），
// 部分宿主/播放器不会二次跟随，这里脚本侧跟到真正的媒体列表（含 #EXTINF）再返回。
async function expandMaster(url, header, depth) {
  const d = depth || 0;
  if (d >= 3) return url;
  if (!/\.m3u8(\?|$)/i.test(url)) return url;
  let text = null;
  try {
    const res = await OmniBox.request(url, { method: "GET", headers: header || { "User-Agent": UA } });
    if (res && (res.statusCode === 200 || res.status === 200) && res.body) text = String(res.body);
  } catch (e) {
    return url;
  }
  if (!text) return url;
  // 已经是媒体列表，直接用
  if (text.indexOf("#EXTINF") >= 0) return url;
  if (text.indexOf("#EXT-X-STREAM-INF") < 0) return url;
  const lines = text.split("\n").map(function (l) { return l.trim(); });
  let child = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l || l.charAt(0) === "#") continue;
    child = l;
    break;
  }
  if (!child) return url;
  let next;
  try {
    next = new URL(child, url).href;
  } catch (e) {
    return url;
  }
  log("info", "play 展开 master m3u8 第" + (d + 1) + "层 -> " + next.slice(0, 90));
  return expandMaster(next, header, d + 1);
}

// play 兜底：任何异常都返回结构合法的对象，绝不让异常冒到宿主的响应解析层
async function playSafe(params, context) {
  const flag = String((params && params.flag) || "搜剧AI");
  try {
    const r = await play(params, context);
    if (r && typeof r === "object" && Array.isArray(r.urls)) {
      if (!r.header) r.header = { "User-Agent": UA };
      if (typeof r.parse !== "number") r.parse = 0;
      return r;
    }
    log("error", "play 返回结构异常，降级空结果");
  } catch (e) {
    log("error", "play 执行异常 " + (e && e.message ? e.message : e));
  }
  return { urls: [], flag: flag, header: { "User-Agent": UA }, parse: 0 };
}

module.exports = { home, category, detail, search, play: playSafe };
runner.run(module.exports);
