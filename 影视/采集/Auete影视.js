// @name Auete影视
// @author 梦
// @description 刮削：不支持，弹幕：不支持，嗅探：不支持，支持站内直链播放
// @version 1.1.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/Auete影视.js

const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");

const ENV_HOST = String(process.env.AUETE_HOST || process.env.SITE_HOST || process.env.SITE_API || "").trim().replace(/\/+$/, "");
const DEFAULT_HOSTS = ["https://au325.com", "https://aeete.com", "https://www.aeete.com"];
const HOST_POOL = ENV_HOST ? [ENV_HOST, ...DEFAULT_HOSTS.filter((h) => h !== ENV_HOST)] : DEFAULT_HOSTS.slice();
let HOST = HOST_POOL[0];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const BASE_HEADERS = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
  "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
  get Referer() { return `${HOST}/`; },
};
const PLAY_HEADERS = {
  "User-Agent": UA,
  get Referer() { return `${HOST}/`; },
  get Origin() { return HOST; },
};

const CLASS_LIST = [
  { type_id: "Movie", type_name: "电影" },
  { type_id: "Tv", type_name: "电视剧" },
  { type_id: "Zy", type_name: "综艺" },
  { type_id: "Dm", type_name: "动漫" },
  { type_id: "qita", type_name: "其他" },
];

const FILTERS = {
  Movie: [
    {
      key: "cate",
      name: "类型",
      init: "",
      value: [
        { name: "全部", value: "" },
        { name: "喜剧片", value: "xjp" },
        { name: "动作片", value: "dzp" },
        { name: "爱情片", value: "aqp" },
        { name: "科幻片", value: "khp" },
        { name: "恐怖片", value: "kbp" },
        { name: "惊悚片", value: "jsp" },
        { name: "战争片", value: "zzp" },
        { name: "剧情片", value: "jqp" },
      ],
    },
  ],
};

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function logInfo(message, data = null) {
  const output = data ? `${message}: ${JSON.stringify(data)}` : message;
  OmniBox.log("info", `[Auete影视] ${output}`);
}

function logError(message, error) {
  OmniBox.log("error", `[Auete影视] ${message}: ${error?.message || error}`);
}

function buildUrl(path) {
  if (!path) return HOST;
  if (/^https?:\/\//i.test(path)) return path;
  return `${HOST}${path.startsWith("/") ? path : `/${path}`}`;
}

function cleanText(text) {
  return String(text || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtml(text) {
  return String(text || "")
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

async function requestHtml(url, extraHeaders = {}) {
  if (/^https?:\/\//i.test(url)) {
    const response = await OmniBox.request(url, {
      method: "GET",
      timeout: 12000,
      headers: { ...BASE_HEADERS, ...extraHeaders, Referer: extraHeaders.Referer || `${HOST}/` },
    });
    if (response.statusCode !== 200 || !response.body || /Redirecting\.\.\./i.test(String(response.body).slice(0, 6000))) {
      throw new Error(`HTTP ${response.statusCode} or redirect shell`);
    }
    HOST = new URL(url).origin;
    return response.body || "";
  }
  const path = url.startsWith("/") ? url : `/${url}`;
  const candidates = [...new Set([HOST, ...HOST_POOL])];
  let lastErr = "";
  for (const base of candidates) {
    try {
      const fullUrl = `${base}${path}`;
      const response = await OmniBox.request(fullUrl, {
        method: "GET",
        timeout: 12000,
        headers: { ...BASE_HEADERS, ...extraHeaders, Referer: extraHeaders.Referer || `${base}/` },
      });
      const body = response.body || "";
      if (response.statusCode === 200 && body && !/Redirecting\.\.\./i.test(body.slice(0, 6000))) {
        HOST = base;
        return body;
      }
      lastErr = `HTTP ${response.statusCode}`;
    } catch (e) {
      lastErr = e?.message || String(e);
    }
  }
  throw new Error(lastErr || "no reachable host");
}

function normalizePic(url) {
  const pic = String(url || "").trim();
  if (!pic) return "";
  if (/^https?:\/\//i.test(pic)) return pic;
  if (pic.startsWith("//")) return `https:${pic}`;
  return buildUrl(pic);
}

function getClassName(typeId) {
  return CLASS_LIST.find((item) => item.type_id === typeId)?.type_name || typeId;
}

function parseListItems(html, fallbackTypeId = "") {
  const list = [];
  const blockRe = /<li\b[^>]*data-href="((?:\/(?:Movie|Tv|Zy|Dm|qita)\/)[^"]+)"[^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = blockRe.exec(html))) {
    const detailPath = m[1];
    if (detailPath.split("/").filter(Boolean).length < 3) continue;
    const inner = m[2] || "";
    const pic = normalizePic((inner.match(/<img\b[^>]*\bsrc="([^"]+)"/i) || inner.match(/data-original="([^"]+)"/i) || [])[1] || "");
    const alt = decodeHtml((inner.match(/<img\b[^>]*\balt="([^"]*)"/i) || [])[1] || "");
    const remarks = cleanText(((inner.match(/<(?:span|button|div)\b[^>]*class="[^"]*hdtag[^"]*"[^>]*>([\s\S]*?)<\/(?:span|button|div)>/i) || [])[1] || ""));
    const h2Title = decodeHtml(((inner.match(/<h2[^>]*>[\s\S]*?<a[^>]*title="([^"]+)"/i) || inner.match(/<a\b[^>]*title="([^"]+)"/i) || [])[1] || ""));
    const titleName = cleanText(h2Title || alt);
    if (!titleName) continue;
    const typeId = getTypeIdFromPath(detailPath) || fallbackTypeId;
    list.push({
      vod_id: detailPath,
      vod_name: titleName,
      vod_pic: pic,
      vod_remarks: remarks,
      vod_douban_score: "",
      type_id: typeId,
      type_name: getClassName(typeId),
    });
  }
  return dedupeByVodId(list);
}

function dedupeByVodId(list) {
  const seen = new Set();
  return (list || []).filter((item) => {
    const key = item?.vod_id;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getTypeIdFromPath(path) {
  const match = String(path || "").match(/^\/(Movie|Tv|Zy|Dm|qita)\//i);
  return match ? match[1] : "";
}

function buildCategoryUrl(typeId, page, extend = {}) {
  const p = Number(page || 1);
  const cate = String(extend?.cate || "").trim();
  const prefix = cate ? `/${typeId}/${cate}` : `/${typeId}`;
  if (p <= 1) return `${prefix}/index.html`;
  return `${prefix}/index${p}.html`;
}

function extractPageCount(html, typeId, cate = "") {
  const prefix = cate ? `/${typeId}/${cate}/index` : `/${typeId}/index`;
  const regex = new RegExp(`${prefix}(\\d+)\\.html`, "gi");
  let maxPage = 1;
  let match;
  while ((match = regex.exec(html))) {
    const p = parseInt(match[1], 10);
    if (!Number.isNaN(p) && p > maxPage) maxPage = p;
  }
  const totalMatch = String(html || "").match(/共\s*(\d+)\s*页/);
  if (totalMatch) maxPage = Math.max(maxPage, parseInt(totalMatch[1], 10) || 1);
  return maxPage;
}

function encodePlayMeta(meta) {
  return Buffer.from(JSON.stringify(meta || {}), "utf8").toString("base64");
}

function decodePlayMeta(str) {
  try {
    return JSON.parse(Buffer.from(String(str || ""), "base64").toString("utf8") || "{}");
  } catch {
    return {};
  }
}

async function home(params, context) {
  try {
    const html = await requestHtml("/");
    const list = parseListItems(html);
    logInfo("首页解析完成", { classCount: CLASS_LIST.length, listCount: list.length });
    return {
      class: CLASS_LIST.map((item) => ({ ...item })),
      filters: FILTERS,
      list,
    };
  } catch (error) {
    logError("home 失败", error);
    return {
      class: CLASS_LIST.map((item) => ({ ...item })),
      filters: FILTERS,
      list: [],
    };
  }
}

async function category(params, context) {
  try {
    const typeId = String(params.type_id || params.tid || "Movie");
    const page = Number(params.page || 1);
    const extend = params.extend || {};
    const url = buildCategoryUrl(typeId, page, extend);
    const html = await requestHtml(url);
    const list = parseListItems(html, typeId);
    const pagecount = extractPageCount(html, typeId, String(extend?.cate || ""));
    logInfo("分类解析完成", { typeId, page, listCount: list.length, pagecount, extend });
    return {
      page,
      pagecount: Math.max(pagecount, page),
      total: Math.max(list.length, 1) * Math.max(pagecount, page),
      list,
    };
  } catch (error) {
    logError("category 失败", error);
    return {
      page: Number(params.page || 1),
      pagecount: Number(params.page || 1),
      total: 0,
      list: [],
    };
  }
}

async function detail(params, context) {
  try {
    const vodId = String(params.vod_id || params.videoId || params.id || "");
    if (!vodId) throw new Error("缺少 vodId");
    const html = await requestHtml(vodId);

    const titleRaw = cleanText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "") ||
      cleanText(html.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] || "");
    const coverMatch = html.match(/<meta property="og:image" content="([^"]+)"/i) ||
      html.match(/<div[^>]*class="[^"]*cover[^"]*"[^>]*>[\s\S]*?<img\s+src="([^"]+)"/i);
    const vodPic = normalizePic(coverMatch?.[1] || "");

    const infoMap = {};
    const infoRegex = /◎([^：:<>]+)[:：]\s*([\s\S]*?)<\/p>/gi;
    let infoMatch;
    while ((infoMatch = infoRegex.exec(html))) {
      infoMap[cleanText(infoMatch[1]).replace(/^影片/, "")] = cleanText(infoMatch[2]);
    }
    const pick = (...keys) => { for (const k of keys) if (infoMap[k]) return infoMap[k]; return ""; };

    const summaryMatch = html.match(/<meta property="og:description" content="([^"]+)"/i);
    const contentText = cleanText(decodeHtml(summaryMatch?.[1] || "")) || pick("简介", "剧情简介");

    const vodPlaySources = [];
    const blockRe = /<div\b[^>]*class="[^"]*\bplay-card\b[^"]*"[^>]*>([\s\S]*?)<\/ul>\s*<\/div>\s*<\/div>/gi;
    let bm;
    let idx = 0;
    while ((bm = blockRe.exec(html))) {
      const chunk = bm[1] || "";
      const headHtml = chunk.split(/<ul\b/i)[0] || "";
      let sourceName = cleanText((headHtml.match(/<b>([\s\S]*?)<\/b>/i) || [])[1] || "");
      sourceName = sourceName.replace(/『[\s\S]*?』/g, "").trim() || `线路${++idx}`;
      if (vodPlaySources.some((s) => s.name === sourceName)) sourceName = `${sourceName}${++idx}`;
      const episodes = [];
      const episodeRegex = /<a\b[^>]*?href="([^"]*play-\d+-\d+\.html)"[^>]*>([\s\S]*?)<\/a>/gi;
      let em;
      while ((em = episodeRegex.exec(chunk))) {
        const innerText = cleanText(em[2] || "");
        const titleAttr = cleanText((em[0].match(/title="([^"]*)"/i) || [])[1] || "");
        const episodeTitle = innerText || titleAttr || "播放";
        episodes.push({
          name: episodeTitle,
          playId: encodePlayMeta({
            playPath: em[1],
            source: sourceName,
            episodeName: episodeTitle,
            referer: buildUrl(vodId),
            vodName: pick("片名") || titleRaw,
          }),
        });
      }
      if (episodes.length) vodPlaySources.push({ name: sourceName, episodes });
    }
    if (!vodPlaySources.length) {
      // 兼容单线路无 play-card 包裹模板
      const episodes = [];
      const episodeRegex = /<a\b[^>]*?href="([^"]*play-\d+-\d+\.html)"[^>]*>([\s\S]*?)<\/a>/gi;
      let em;
      while ((em = episodeRegex.exec(html))) {
        const episodeTitle = cleanText(em[2] || "") || "播放";
        episodes.push({ name: episodeTitle, playId: encodePlayMeta({ playPath: em[1], source: "默认", episodeName: episodeTitle, referer: buildUrl(vodId), vodName: titleRaw }) });
      }
      if (episodes.length) vodPlaySources.push({ name: "默认线路", episodes });
    }

    const typeId = getTypeIdFromPath(vodId);
    const vodName = pick("片名") || titleRaw;
    const vodDetail = {
      vod_id: vodId,
      vod_name: vodName,
      vod_pic: vodPic,
      type_id: typeId,
      type_name: getClassName(typeId),
      vod_year: (pick("上映年份", "年份").match(/\d{4}/) || [""])[0],
      vod_area: pick("地区"),
      vod_director: pick("导演"),
      vod_actor: pick("主演"),
      vod_remarks: pick("状态", "备注"),
      vod_douban_score: pick("豆瓣评分", "评分"),
      vod_content: contentText,
      vod_play_sources: vodPlaySources,
    };
    logInfo("详情解析完成", { vodId, sourceCount: vodPlaySources.length });
    return { list: [vodDetail] };
  } catch (error) {
    logError("detail 失败", error);
    return { list: [] };
  }
}

async function search(params, context) {
  try {
    const wd = String(params.wd || params.keyword || params.key || "").trim();
    if (!wd) return { page: 1, pagecount: 1, total: 0, list: [] };
    const searchUrl = `/search.php?searchword=${encodeURIComponent(wd)}`;
    const html = await requestHtml(searchUrl);
    let list = dedupeByVodId(parseListItems(html));
    if (!list.length) list = dedupeByVodId(parseSearchItems(html));
    logInfo("搜索解析完成", { wd, listCount: list.length });
    return { page: 1, pagecount: 1, total: list.length, list };
  } catch (error) {
    logError("search 失败", error);
    return { page: 1, pagecount: 1, total: 0, list: [] };
  }
}

function parseSearchItems(html) {
  const list = [];
  const anchorRegex = /<a\s+[^>]*href="((?:\/(?:Movie|Tv|Zy|Dm|qita)\/[^"?#]+\/))"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRegex.exec(html))) {
    const detailPath = match[1];
    if (detailPath.split("/").filter(Boolean).length < 3) continue;
    const inner = match[2] || "";
    const titleAttr = inner.match(/title="([^"]+)"/i)?.[1] || match[0].match(/title="([^"]+)"/i)?.[1] || "";
    const title = cleanText(titleAttr || inner);
    if (!detailPath || !title || /首页|电视剧|综艺|动漫|留言|更多|全部$/.test(title)) continue;
    if (/^电影$|^动作片$|^喜剧片$|^科幻片$|^恐怖片$/.test(title)) continue;
    const windowStart = Math.max(0, match.index - 600);
    const windowEnd = Math.min(html.length, match.index + 1400);
    const snippet = html.slice(windowStart, windowEnd);
    const pic = normalizePic(snippet.match(/<img\s+[^>]*src="([^"]+)"/i)?.[1] || "");
    const remarks = cleanText(snippet.match(/<(?:span|button|div)\b[^>]*class="[^"]*hdtag[^"]*"[^>]*>([\s\S]*?)<\/(?:span|button|div)>/i)?.[1] || "");
    const typeId = getTypeIdFromPath(detailPath);
    list.push({
      vod_id: detailPath,
      vod_name: title,
      vod_pic: pic,
      vod_remarks: remarks,
      vod_douban_score: "",
      type_id: typeId,
      type_name: getClassName(typeId),
    });
  }
  return list;
}

async function play(params, context) {
  try {
    const meta = decodePlayMeta(params.play_id || params.playId || params.id || "");
    const playPath = meta.playPath || "";
    if (!playPath) {
      throw new Error("缺少 playPath");
    }
    const html = await requestHtml(playPath, {
      Referer: meta.referer || `${HOST}/`,
    });
    const pn = cleanText(html.match(/var\s+pn\s*=\s*"([^"]+)"/i)?.[1] || "");
    const encodedNow = cleanText(html.match(/var\s+now\s*=\s*base64decode\("([^"]+)"\)/i)?.[1] || "");
    const encodedNext = cleanText(html.match(/var\s+next\s*=\s*base64decode\("([^"]+)"\)/i)?.[1] || "");
    let directUrl = "";
    for (const enc of [encodedNow, encodedNext]) {
      if (!enc) continue;
      const decoded = Buffer.from(enc, "base64").toString("utf8").trim();
      if (/^https?:\/\//i.test(decoded)) { directUrl = decoded; break; }
    }
    if (!directUrl) {
      directUrl = cleanText(html.match(/https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/i)?.[0] || "");
    }
    if (!directUrl) {
      throw new Error(`未找到直链，pn=${pn}`);
    }

    Promise.resolve().then(async () => {
      let totalDuration;
      try {
        const mediaInfo = await OmniBox.getVideoMediaInfo(directUrl, PLAY_HEADERS);
        const duration = Number(mediaInfo?.format?.duration || 0);
        if (Number.isFinite(duration) && duration > 0) {
          totalDuration = Math.round(duration);
        }
      } catch (error) {
        logInfo("获取媒体时长失败，跳过 totalDuration", { message: error?.message || String(error) });
      }

      try {
        const historyPayload = {
          vodId: meta.referer || meta.vodName || playPath,
          title: meta.vodName || "Auete影视",
          episode: playPath,
          episodeName: meta.episodeName || undefined,
          playUrl: directUrl,
          playHeader: PLAY_HEADERS,
          totalDuration,
        };
        await OmniBox.addPlayHistory(historyPayload);
        logInfo("观看记录写入完成", { vodId: historyPayload.vodId, episodeName: historyPayload.episodeName || "", totalDuration: totalDuration || 0 });
      } catch (error) {
        logInfo("写入观看记录失败", { message: error?.message || String(error) });
      }
    }).catch((error) => {
      logInfo("异步播放记录任务异常", { message: error?.message || String(error) });
    });

    const response = {
      parse: 0,
      header: PLAY_HEADERS,
      urls: [
        {
          name: meta.episodeName || "播放",
          url: directUrl
        },
      ]};
    logInfo("播放解析完成", { playPath, pn, hasDirectUrl: Boolean(directUrl) });
    return response;
  } catch (error) {
    logError("play 失败", error);
    return {
      parse: 0,
      urls: [],
    };
  }
}
