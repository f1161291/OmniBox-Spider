// @name 瓜子APP
// @author 
// @description 刮削：支持，弹幕：支持，嗅探：支持
// @version 2.0.0
// @dependencies: axios
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/瓜子.js

/**
 * ============================================================================
 * 瓜子APP - OmniBox 爬虫脚本（v2.0.0 · 改用官方网页端 /Pc 接口）
 * ============================================================================
 *
 * 为什么不再走 App 端 /App 接口：
 *   App 端（apinew.uozvr.com + RSA/AES 签名 + signUp/signIn token）返回的
 *   vd.wmvbo.com 直链带网宿 URL 鉴权时间戳，2026-12 起对所有请求头组合一律
 *   403（Access Denied），App 端链路已无法直接播放。
 *
 * 现在改用官方网页端（PC）接口：
 *   - 接口域：haiwaiapi.1fc8ab0.com（备用 api.anctjd.com / api.nstpsw.com / sdapi.gkfun2x.com）
 *   - 请求：POST JSON {"params": AES-128-CBC(hex)}，Key=181cc88340ae5b2b，IV=4423d1e2773476ce
 *   - 响应：{code,data}，data 为 hex 密文，同 Key/IV 解密后为 JSON
 *   - 无需 token / 签名 / 设备注册
 *   - 播放直链为普通 m3u8（wjm.eny7kg.com），仅需浏览器 UA + Referer: https://gz360.tv/
 * ============================================================================
 */

const OmniBox = require("omnibox_sdk");
const crypto = require("crypto");
const axios = require("axios");

const NAME = "瓜子APP";

/* ============================================================================
 * 常量与配置
 * ============================================================================ */

const WEB_HOSTS = [
    "https://haiwaiapi.1fc8ab0.com",
    "https://api.anctjd.com",
    "https://api.nstpsw.com",
    "https://sdapi.gkfun2x.com",
];

const AES_KEY = Buffer.from("181cc88340ae5b2b", "utf8");
const AES_IV = Buffer.from("4423d1e2773476ce", "utf8");

const WEB_ORIGIN = process.env.GUAZI_WEB_ORIGIN || "https://gz360.tv";
const IMAGE_HOST = "https://images.67c6c7a.com";

// 网页端播放直链需要的请求头（浏览器 UA + Referer），可用环境变量覆盖
const PLAY_UA =
    process.env.GUAZI_PLAY_UA !== undefined
        ? process.env.GUAZI_PLAY_UA
        : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PLAY_REFERER =
    process.env.GUAZI_PLAY_REFERER !== undefined ? process.env.GUAZI_PLAY_REFERER : WEB_ORIGIN + "/";

const DANMU_API = process.env.DANMU_API || "";
const BAD_HOST_COOLDOWN = 5 * 60 * 1000;

const API_PATHS = {
    CONDITION: "/Pc/Search/GetCondition",
    HOME: "/Pc/Index/CategoryList",
    CATEGORY: "/Pc/Search/GetConditionList",
    SEARCH: "/Pc/Search/GetList",
    VOD_INFO: "/Pc/Resource/GetVodInfo",
    PLAY_LIST: "/Pc/Resource/GetOnePlayList",
};

const state = {
    apiHost: "",
    badHosts: new Map(),
};

/* ============================================================================
 * 日志与通用工具
 * ============================================================================ */

const logInfo = (message, data = null) => {
    if (data) {
        OmniBox.log("info", `[${NAME}] ${message}: ${JSON.stringify(data)}`);
    } else {
        OmniBox.log("info", `[${NAME}] ${message}`);
    }
};

const logError = (message, error) => {
    OmniBox.log("error", `[${NAME}] ${message}: ${(error && error.message) || error}`);
};

const logWarn = (message) => {
    OmniBox.log("warn", `[${NAME}] ${message}`);
};

/* ============================================================================
 * 缓存（内存，简单 TTL）
 * ============================================================================ */

const cache = {
    data: new Map(),
    ttl: {
        condition: 30 * 60 * 1000,
        category: 5 * 60 * 1000,
        detail: 10 * 60 * 1000,
        search: 2 * 60 * 1000,
    },
    get(key) {
        const item = this.data.get(key);
        if (!item) return null;
        if (Date.now() > item.expire) {
            this.data.delete(key);
            return null;
        }
        return item.value;
    },
    set(key, value, type = "category") {
        this.data.set(key, { value, expire: Date.now() + (this.ttl[type] || 0) });
        if (this.data.size > 200) this.data.clear();
    },
};

/* ============================================================================
 * 加解密与网络请求
 * ============================================================================ */

/** AES-128-CBC(PKCS7) → hex */
function encryptParams(jsonText) {
    const cipher = crypto.createCipheriv("aes-128-cbc", AES_KEY, AES_IV);
    let out = cipher.update(jsonText, "utf8", "hex");
    out += cipher.final("hex");
    return out;
}

/** hex → AES-128-CBC(PKCS7) → jsonText */
function decryptData(hexText) {
    const decipher = crypto.createDecipheriv("aes-128-cbc", AES_KEY, AES_IV);
    let out = decipher.update(String(hexText).trim(), "hex", "utf8");
    out += decipher.final("utf8");
    return out;
}

const client = axios.create({
    timeout: 15000,
    maxRedirects: 0,
    headers: {
        Accept: "application/json, text/plain, */*",
    },
});

function getCandidateHosts() {
    const now = Date.now();
    for (const [host, until] of state.badHosts.entries()) {
        if (until <= now) state.badHosts.delete(host);
    }
    const list = WEB_HOSTS.filter((h) => !state.badHosts.has(h));
    if (state.apiHost && list.includes(state.apiHost)) {
        // 上次成功的主机优先
        return [state.apiHost, ...list.filter((h) => h !== state.apiHost)];
    }
    return list.length > 0 ? list : [WEB_HOSTS[0]];
}

function markBadHost(host, reason) {
    state.badHosts.set(host, Date.now() + BAD_HOST_COOLDOWN);
    if (state.apiHost === host) state.apiHost = "";
    logWarn(`接口域名不可用，切换备用域名: ${host} (${reason})`);
}

/**
 * 调用网页端接口
 * @param {string} path    接口路径，如 /Pc/Index/CategoryList
 * @param {object} payload 业务参数（自动做 AES 加密、包成 {params:hex}）
 * @param {object} options { cacheType }
 */
async function webRequest(path, payload = {}, options = {}) {
    const cacheType = options.cacheType || "";
    const cacheKey = cacheType ? `${path}|${JSON.stringify(payload)}` : "";
    if (cacheType) {
        const cached = cache.get(cacheKey);
        if (cached) {
            logInfo("使用缓存数据", { path });
            return cached;
        }
    }

    const body = JSON.stringify({ params: encryptParams(JSON.stringify(payload || {})) });
    const headers = {
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": PLAY_UA,
        Origin: WEB_ORIGIN,
        Referer: WEB_ORIGIN + "/",
    };

    const hosts = getCandidateHosts();
    let lastError = null;
    for (let i = 0; i < hosts.length; i++) {
        const host = hosts[i];
        try {
            const res = await client.post(`${host}${path}`, body, {
                headers,
                validateStatus: () => true,
                responseType: "text",
                transformResponse: [(d) => d],
            });
            if (res.status < 200 || res.status >= 400) {
                throw new Error(`HTTP ${res.status}`);
            }
            const raw = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
            let json;
            try {
                json = JSON.parse(raw);
            } catch (e) {
                throw new Error("非 JSON 响应");
            }
            if (!json || typeof json !== "object") {
                throw new Error("无效响应结构");
            }
            if (json.code != null && Number(json.code) !== 200 && Number(json.code) !== 0) {
                // 业务错误：与域名无关，直接抛出
                const err = new Error(`接口返回错误(${json.code}): ${json.msg || ""}`);
                err.bizError = true;
                throw err;
            }

            let data = json.data;
            if (typeof data === "string") {
                try {
                    data = JSON.parse(decryptData(data));
                } catch (e) {
                    throw new Error(`响应解密失败: ${e.message}`);
                }
            }
            if (data == null) data = {};

            state.apiHost = host;
            state.badHosts.delete(host);
            if (cacheType) cache.set(cacheKey, data, cacheType);
            logInfo("API请求成功", { path, host });
            return data;
        } catch (e) {
            if (e && e.bizError) throw e;
            lastError = e;
            markBadHost(host, (e && e.message) || String(e));
        }
    }
    throw lastError || new Error(`所有接口域名均不可用: ${path}`);
}

/* ============================================================================
 * 数据映射工具
 * ============================================================================ */

function normalizePic(raw) {
    let u = String(raw || "").trim();
    if (!u) return "";
    if (/^https?:\/\//i.test(u)) return u;
    if (u.startsWith("//")) return "https:" + u;
    return IMAGE_HOST + (u.startsWith("/") ? u : "/" + u);
}

function formatRemarks(vod = {}) {
    const nc = String(vod.new_continue || "").trim();
    if (nc && nc !== "0") return nc;
    const cont = String(vod.vod_continu == null ? "" : vod.vod_continu).trim();
    if (cont && cont !== "0") {
        return /^\d+$/.test(cont) ? `更新至${cont}集` : cont;
    }
    const title = String(vod.vod_title || "").trim();
    if (title) return title;
    const score = String(vod.vod_scroe || "").trim();
    if (score && score !== "0" && score !== "0.0") return `${score}分`;
    return "电影";
}

function mapVod(item = {}) {
    const id = String(item.vod_id == null ? "" : item.vod_id).trim();
    const name = String(item.vod_name || item.c_name || "").trim();
    return {
        vod_id: id,
        vod_name: name,
        vod_pic: normalizePic(item.vod_pic || item.c_pic || item.pic),
        vod_remarks: formatRemarks(item),
    };
}

const getResolutionScore = (res) => {
    const r = String(res || "").toLowerCase().replace("p", "");
    if (r === "8k") return 100;
    if (r === "4k" || r === "2160") return 90;
    if (r === "1440") return 80;
    if (r === "1080") return 70;
    if (r === "720") return 60;
    if (r === "480") return 50;
    return 10;
};

/* ============================================================================
 * 弹幕与元数据工具
 * ============================================================================ */

const preprocessTitle = (title) => {
    if (!title) return "";
    return title
        .replace(/4[kK]|[xX]26[45]|720[pP]|1080[pP]|2160[pP]/g, " ")
        .replace(/[hH]\.?26[45]/g, " ")
        .replace(/BluRay|WEB-DL|HDR|REMUX/gi, " ")
        .replace(/\.mp4|\.mkv|\.avi|\.flv/gi, " ");
};

const chineseToArabic = (cn) => {
    const map = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    if (!isNaN(cn)) return parseInt(cn, 10);
    if (cn.length === 1) return map[cn] || cn;
    if (cn.length === 2) {
        if (cn[0] === "十") return 10 + map[cn[1]];
        if (cn[1] === "十") return map[cn[0]] * 10;
    }
    if (cn.length === 3) return map[cn[0]] * 10 + map[cn[2]];
    return cn;
};

const extractEpisode = (title) => {
    if (!title) return "";
    const processedTitle = preprocessTitle(title).trim();
    const cnMatch = processedTitle.match(/第\s*([零一二三四五六七八九十0-9]+)\s*[集话章节回期]/);
    if (cnMatch) return String(chineseToArabic(cnMatch[1]));
    const seMatch = processedTitle.match(/[Ss](?:\d{1,2})?[-._\s]*[Ee](\d{1,3})/i);
    if (seMatch) return seMatch[1];
    const epMatch = processedTitle.match(/\b(?:EP|E)[-._\s]*(\d{1,3})\b/i);
    if (epMatch) return epMatch[1];
    return "";
};

const buildFileNameForDanmu = (vodName, episodeTitle) => {
    if (!vodName) return "";
    if (!episodeTitle || episodeTitle === "正片" || episodeTitle === "播放") return vodName;
    const digits = extractEpisode(episodeTitle);
    if (digits) {
        const epNum = parseInt(digits, 10);
        if (epNum > 0) {
            return epNum < 10 ? `${vodName} S01E0${epNum}` : `${vodName} S01E${epNum}`;
        }
    }
    return vodName;
};

const buildScrapedDanmuFileName = (scrapeData, scrapeType, mapping, fallbackVodName, fallbackEpisodeName) => {
    if (!scrapeData) return buildFileNameForDanmu(fallbackVodName, fallbackEpisodeName);
    if (scrapeType === "movie") return scrapeData.title || fallbackVodName;
    const title = scrapeData.title || fallbackVodName;
    const seasonAirYear = scrapeData.seasonAirYear || "";
    const seasonNumber = mapping?.seasonNumber || 1;
    const episodeNumber = mapping?.episodeNumber || 1;
    return `${title}.${seasonAirYear}.S${String(seasonNumber).padStart(2, "0")}E${String(episodeNumber).padStart(2, "0")}`;
};

const matchDanmu = async (fileName) => {
    if (!DANMU_API || !fileName) return [];
    try {
        logInfo(`匹配弹幕: ${fileName}`);
        const matchUrl = `${DANMU_API}/api/v2/match`;
        const response = await OmniBox.request(matchUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "User-Agent": PLAY_UA,
            },
            body: JSON.stringify({ fileName }),
        });
        if (response.statusCode !== 200) {
            logInfo(`弹幕匹配失败: HTTP ${response.statusCode}`);
            return [];
        }
        const matchData = JSON.parse(response.body);
        if (!matchData.isMatched) return [];
        const matches = matchData.matches || [];
        if (matches.length === 0) return [];
        const firstMatch = matches[0];
        const episodeId = firstMatch.episodeId;
        const animeTitle = firstMatch.animeTitle || "";
        const episodeTitle = firstMatch.episodeTitle || "";
        if (!episodeId) return [];
        let danmakuName = "弹幕";
        if (animeTitle && episodeTitle) danmakuName = `${animeTitle} - ${episodeTitle}`;
        else if (animeTitle) danmakuName = animeTitle;
        else if (episodeTitle) danmakuName = episodeTitle;
        return [{ name: danmakuName, url: `${DANMU_API}/api/v2/comment/${episodeId}?format=xml` }];
    } catch (e) {
        logWarn(`弹幕匹配失败: ${e.message}`);
        return [];
    }
};

const encodeMeta = (obj) => {
    try {
        return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
    } catch {
        return "";
    }
};

const decodeMeta = (str) => {
    try {
        const raw = Buffer.from(str, "base64").toString("utf8");
        return JSON.parse(raw);
    } catch {
        return {};
    }
};

/** 从形如 "164388/12" 的 vod_id 中取出纯数字 ID */
const extractVodIdForApi = (rawVideoId) => {
    const text = String(rawVideoId || "").trim();
    if (!text) return "";
    const decoded = decodeURIComponent(text);
    const pathMatch = decoded.match(/\/id\/(\d+)\.html/i);
    if (pathMatch?.[1]) return pathMatch[1];
    const firstPart = decoded.split("/")[0];
    if (/^\d+$/.test(firstPart)) return firstPart;
    return decoded;
};

/* ============================================================================
 * OmniBox 接口实现
 * ============================================================================ */

/**
 * 获取首页数据
 */
async function home(params, context) {
    try {
        logInfo("处理首页请求");
        const [cond, homeData] = await Promise.all([
            webRequest(API_PATHS.CONDITION, {}, { cacheType: "condition" }),
            webRequest(API_PATHS.HOME, {}, { cacheType: "category" }),
        ]);

        const classes = (cond.column || [])
            .filter((c) => Number(c.value) !== 0)
            .map((c) => ({ type_id: String(c.value), type_name: c.name }));

        const areaVals = (cond.area || []).map((a) => ({ name: a.name, value: String(a.value) }));
        const yearVals = (cond.year || []).map((y) => ({ name: y.name, value: String(y.value) }));
        const sortVals = Object.values(cond.sort || {}).map((s) => ({ name: s.name, value: String(s.value) }));

        const filters = {};
        classes.forEach((c) => {
            filters[c.type_id] = [
                { key: "area", name: "地区", init: "0", value: areaVals.length ? areaVals : [{ name: "全部", value: "0" }] },
                { key: "year", name: "年份", init: "0", value: yearVals.length ? yearVals : [{ name: "全部", value: "0" }] },
                {
                    key: "sort",
                    name: "排序",
                    init: sortVals.length ? sortVals[0].value : "d_id",
                    value: sortVals.length ? sortVals : [{ name: "综合", value: "d_id" }],
                },
            ];
        });

        const list = [];
        const seen = new Set();
        for (const group of homeData.list || []) {
            for (const card of group.list || []) {
                const id = String(card.vod_id == null ? "" : card.vod_id).trim();
                if (!id || seen.has(id)) continue;
                seen.add(id);
                list.push(mapVod(card));
            }
        }

        logInfo("首页获取成功", { classes: classes.length, list: list.length });
        return { class: classes, filters, list };
    } catch (error) {
        logError("获取首页数据失败", error);
        return { class: [], filters: {}, list: [] };
    }
}

/**
 * 获取分类数据
 */
async function category(params, context) {
    const categoryId = params.categoryId;
    const page = parseInt(params.page || 1, 10) || 1;
    const f = params.filters || params.extend || params.ext || {};
    if (!categoryId) {
        logError("获取分类数据失败", new Error("分类ID不能为空"));
        return { page, pagecount: 0, list: [], total: 0 };
    }
    try {
        const sort = String(f.sort || "d_id");
        const area = String(f.area == null ? "0" : f.area);
        const year = String(f.year == null ? "0" : f.year);

        const payload = {
            page,
            page_size: 24,
            sort,
            tid: /^\d+$/.test(String(categoryId)) ? Number(categoryId) : categoryId,
        };
        if (area && area !== "0") payload.area = area;
        if (year && year !== "0") payload.year = year;

        logInfo("获取分类列表", { categoryId, page, area, year, sort });

        const data = await webRequest(API_PATHS.CATEGORY, payload, { cacheType: "category" });
        const rawList = Array.isArray(data.list) ? data.list : [];
        const list = rawList.map(mapVod);
        const total = Number(data.total || 0);
        const pageSize = rawList.length > 0 ? rawList.length : 24;
        const pagecount = total > 0 ? Math.max(1, Math.ceil(total / pageSize)) : list.length > 0 ? page + 1 : page;

        logInfo("分类列表获取成功", { count: list.length, pagecount, total });
        return { list, page, pagecount, total };
    } catch (error) {
        logError("获取分类数据失败", error);
        return { page, pagecount: 0, list: [] };
    }
}

/**
 * 搜索视频
 */
async function search(params, context) {
    const keyword = String(params.keyword || params.wd || params.words || "").trim();
    const page = parseInt(params.page || 1, 10) || 1;
    if (!keyword) {
        return { page: 1, pagecount: 0, list: [] };
    }
    try {
        logInfo("执行搜索", { keyword, page });
        const data = await webRequest(API_PATHS.SEARCH, { keywords: keyword, page, page_size: 24 }, { cacheType: "search" });
        const rawList = Array.isArray(data.list) ? data.list : [];
        const list = rawList.map(mapVod);
        // 搜索接口不返回 total，按单页 24 条推断是否还有下一页
        const pagecount = list.length >= 24 ? page + 1 : page;
        logInfo("搜索完成", { keyword, count: list.length });
        return { list, page, pagecount };
    } catch (error) {
        logError("搜索视频失败", error);
        return { page: 1, pagecount: 0, list: [] };
    }
}

/**
 * 获取播放列表（全部选集）
 */
async function fetchEpisodes(vodId) {
    const episodes = [];
    const seen = new Set();
    let total = 0;
    for (let pg = 1; pg <= 6; pg++) {
        const pl = await webRequest(API_PATHS.PLAY_LIST, { vod_id: vodId, page: pg, page_size: 100 }, { cacheType: "detail" });
        const arr = Array.isArray(pl.urls) ? pl.urls : [];
        total = Number(pl.total_vod_vurl || 0) || total;
        for (const u of arr) {
            const url = String(u.url || "").trim();
            if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
            seen.add(url);
            episodes.push({
                name: String(u.name || "").trim() || `第${episodes.length + 1}集`,
                url,
                resolution: String(u.resolution || ""),
            });
        }
        if (arr.length === 0 || arr.length < 100 || (total > 0 && episodes.length >= total)) break;
    }
    return episodes;
}

/**
 * 获取视频详情
 */
async function detail(params, context) {
    try {
        const videoId = params.videoId || params.video_id || params.id || params.ids;
        if (!videoId) throw new Error("视频ID不能为空");

        const ids = Array.isArray(videoId) ? videoId : [videoId];
        logInfo("获取视频详情", { videoId: ids });
        const results = [];

        await Promise.all(
            ids.map(async (idStr) => {
                try {
                    const videoIdForScrape = String(idStr || "");
                    const vodIdRaw = extractVodIdForApi(idStr);
                    const vodKey = /^\d+$/.test(vodIdRaw) ? Number(vodIdRaw) : vodIdRaw;

                    const [infoData, episodes] = await Promise.all([
                        webRequest(API_PATHS.VOD_INFO, { vod_id: vodKey }, { cacheType: "detail" }),
                        fetchEpisodes(vodKey),
                    ]);

                    const vod = infoData.vodInfo || {};
                    const vodName = String(vod.vod_name || "").trim();
                    if (!vodName && episodes.length === 0) {
                        logWarn(`视频${vodIdRaw}详情为空`);
                        return;
                    }

                    // 兜底：选集为空但详情里有 play_url
                    if (episodes.length === 0 && /^https?:\/\//i.test(String(vod.play_url || ""))) {
                        episodes.push({
                            name: String(vod.default_play_name || "正片"),
                            url: String(vod.play_url),
                            resolution: "",
                        });
                    }
                    // 同分辨率多线路时，按清晰度从高到低排序（保持候选稳定）
                    if (episodes.some((e) => e.resolution)) {
                        episodes.sort((a, b) => getResolutionScore(b.resolution) - getResolutionScore(a.resolution));
                    }

                    const sourceName = "瓜子专线";
                    const vodPlaySources = [{ name: sourceName, episodes: [] }];
                    const scrapeCandidates = [];

                    episodes.forEach((ep, index) => {
                        const fid = `${videoIdForScrape}#${index}`;
                        const playIdForSource = `gzweb:${encodeURIComponent(ep.url)}|||${encodeMeta({
                            v: vodName,
                            e: ep.name,
                            sid: fid,
                            fid,
                        })}`;
                        vodPlaySources[0].episodes.push({ name: ep.name, playId: playIdForSource });
                        scrapeCandidates.push({
                            fid,
                            file_id: fid,
                            file_name: ep.name,
                            name: ep.name,
                            format_type: "video",
                        });
                    });

                    // 刮削元数据（失败不阻塞）
                    let scrapeData = null;
                    let videoMappings = [];
                    if (scrapeCandidates.length > 0) {
                        try {
                            const scrapingResult = await OmniBox.processScraping(videoIdForScrape, vodName, vodName, scrapeCandidates);
                            OmniBox.log("info", `[${NAME}] 刮削处理完成,结果: ${JSON.stringify(scrapingResult || {}).substring(0, 200)}`);
                            const metadata = await OmniBox.getScrapeMetadata(videoIdForScrape);
                            scrapeData = metadata?.scrapeData || null;
                            videoMappings = metadata?.videoMappings || [];
                            logInfo("刮削完成", { vodId: vodIdRaw, mappingCount: videoMappings.length, hasScrapeData: !!scrapeData });
                        } catch (e) {
                            logWarn(`刮削处理失败: ${e.message}`);
                        }
                    }

                    if (vodPlaySources[0].episodes.length > 0 && videoMappings.length > 0) {
                        const eps = vodPlaySources[0].episodes;
                        eps.forEach((ep) => {
                            const metaRaw = (ep.playId || "").includes("|||") ? ep.playId.split("|||")[1] : "";
                            const meta = decodeMeta(metaRaw || "");
                            const mapping = videoMappings.find((m) => m?.fileId === meta.fid);
                            if (mapping?.episodeName) {
                                ep.name = `${mapping.episodeNumber}.${mapping.episodeName}`;
                            }
                        });
                        const hasEpisodeNumber = eps.some((ep) => {
                            const metaRaw = (ep.playId || "").includes("|||") ? ep.playId.split("|||")[1] : "";
                            const meta = decodeMeta(metaRaw || "");
                            const mapping = videoMappings.find((m) => m?.fileId === meta.fid);
                            return mapping && mapping.episodeNumber !== undefined && mapping.episodeNumber !== null;
                        });
                        if (hasEpisodeNumber) {
                            eps.sort((a, b) => {
                                const metaA = decodeMeta((a.playId || "").split("|||")[1] || "");
                                const metaB = decodeMeta((b.playId || "").split("|||")[1] || "");
                                const mapA = videoMappings.find((m) => m?.fileId === metaA.fid) || {};
                                const mapB = videoMappings.find((m) => m?.fileId === metaB.fid) || {};
                                const sDiff = (mapA.seasonNumber || 0) - (mapB.seasonNumber || 0);
                                if (sDiff !== 0) return sDiff;
                                return (mapA.episodeNumber || 0) - (mapB.episodeNumber || 0);
                            });
                        }
                    }

                    const yearStr = String(vod.vod_year || "");
                    const video = {
                        vod_id: videoIdForScrape,
                        vod_name: scrapeData?.title || vodName,
                        vod_pic: scrapeData?.posterPath
                            ? `https://image.tmdb.org/t/p/w500${scrapeData.posterPath}`
                            : normalizePic(vod.vod_pic || vod.pic),
                        vod_year: scrapeData?.releaseDate
                            ? String(scrapeData.releaseDate).substring(0, 4)
                            : yearStr.substring(0, 4),
                        vod_area: vod.vod_area || "",
                        vod_actor:
                            (scrapeData?.credits?.cast || []).slice(0, 5).map((c) => c?.name).filter(Boolean).join(",") ||
                            vod.vod_actor ||
                            "",
                        vod_director:
                            (scrapeData?.credits?.crew || [])
                                .filter((c) => c?.job === "Director" || c?.department === "Directing")
                                .slice(0, 3)
                                .map((c) => c?.name)
                                .filter(Boolean)
                                .join(",") ||
                            vod.vod_director ||
                            "",
                        vod_content: (scrapeData?.overview || vod.vod_use_content || "").trim(),
                        vod_play_sources: vodPlaySources.length > 0 ? vodPlaySources : undefined,
                    };

                    results.push(video);
                } catch (e) {
                    logError(`获取视频${idStr}详情失败`, e);
                }
            })
        );

        logInfo("详情获取成功", { count: results.length });
        return { list: results };
    } catch (error) {
        logError("获取视频详情失败", error);
        return { list: [] };
    }
}

/* ============================================================================
 * 播放
 * ============================================================================ */

function makePlayHeader(referer, ua) {
    const header = { "User-Agent": ua || PLAY_UA };
    if (referer) header.Referer = referer;
    header.Origin = WEB_ORIGIN;
    return header;
}

function hostOf(url) {
    return String(url || "").replace(/^https?:\/\/([^/]+).*$/, "$1");
}

/**
 * 用极小 Range 请求验证直链是否可播（只探一次，用于日志诊断）
 */
async function probePlayUrl(url, header) {
    try {
        const res = await axios.get(url, {
            headers: { ...header, Range: "bytes=0-255" },
            timeout: 6000,
            validateStatus: () => true,
            responseType: "text",
            transformResponse: [(d) => d],
        });
        const body = typeof res.data === "string" ? res.data : "";
        const ok = (res.status === 200 || res.status === 206) && body.includes("#EXTM3U");
        logInfo("播放直链探测", {
            host: hostOf(url),
            status: res.status,
            ct: (res.headers && res.headers["content-type"]) || "",
            ok,
        });
        if (!ok) {
            logWarn(`播放直链返回 ${res.status}（非 200/206 或非 m3u8），若持续失败多为 CDN 地域/IP 限制，可尝试更换网络或代理出口`);
        }
        return ok;
    } catch (e) {
        logWarn(`播放直链探测失败: ${e.message}`);
        return false;
    }
}

/**
 * 获取播放地址
 */
async function play(params, context) {
    let playId = params.playId || "";
    const flag = params.flag || "play";
    const defaultHeader = makePlayHeader(PLAY_REFERER);
    try {
        if (!playId) throw new Error("播放地址ID不能为空");

        let vodName = "";
        let episodeName = "";
        let playMeta = {};

        let mainPlayId = playId;
        if (playId.includes("|||")) {
            const parts = playId.split("|||");
            mainPlayId = parts[0];
            playMeta = decodeMeta(parts[1] || "");
            vodName = playMeta.v || "";
            episodeName = playMeta.e || "";
        }

        let playUrl;
        if (mainPlayId.startsWith("gzweb:")) {
            playUrl = decodeURIComponent(mainPlayId.slice("gzweb:".length));
        } else if (/^https?:\/\//i.test(mainPlayId)) {
            // 兼容宿主直接回传原始直链
            playUrl = mainPlayId;
        } else {
            logError("播放地址ID格式不识别（非 gzweb: 前缀）", new Error(String(mainPlayId).slice(0, 60)));
            return { urls: [], flag, header: defaultHeader, parse: 1 };
        }
        if (!/^https?:\/\//i.test(playUrl)) {
            throw new Error("播放直链无效");
        }

        logInfo("获取播放地址", { host: hostOf(playUrl), playId: String(playId).slice(0, 50) });

        // 弹幕匹配（读取刮削元数据，失败不影响播放）
        let scrapedDanmuFileName = "";
        try {
            const videoIdFromParam = params.vodId ? String(params.vodId) : "";
            const videoIdFromMeta = playMeta?.sid ? String(playMeta.sid).split("#")[0] : "";
            const videoId = videoIdFromParam || videoIdFromMeta;
            if (videoId) {
                const metadata = await OmniBox.getScrapeMetadata(videoId);
                if (metadata && metadata.scrapeData) {
                    const mapping = (metadata.videoMappings || []).find((m) => m?.fileId === playMeta?.fid);
                    scrapedDanmuFileName = buildScrapedDanmuFileName(
                        metadata.scrapeData,
                        metadata.scrapeType || "",
                        mapping,
                        vodName,
                        episodeName
                    );
                    if (metadata.scrapeData.title) vodName = metadata.scrapeData.title;
                    if (mapping?.episodeName) episodeName = mapping.episodeName;
                }
            }
        } catch (e) {
            logWarn(`读取刮削元数据失败: ${e.message}`);
        }

        const header = defaultHeader;

        const playResponse = {
            urls: [{ name: "播放", url: playUrl, header }],
            flag,
            header,
            parse: 0,
        };

        // 探测一次，日志提示
        await probePlayUrl(playUrl, header);

        if (DANMU_API && vodName) {
            const fileName = scrapedDanmuFileName || buildFileNameForDanmu(vodName, episodeName);
            logInfo(`尝试匹配弹幕文件名: ${fileName}`);
            if (fileName) {
                const danmakuList = await matchDanmu(fileName);
                if (danmakuList.length > 0) {
                    playResponse.danmaku = danmakuList;
                    logInfo("弹幕已添加到播放响应");
                }
            }
        } else if (!DANMU_API) {
            logInfo("DANMU_API 未配置，跳过弹幕匹配");
        }

        return playResponse;
    } catch (error) {
        logError("获取播放地址失败", error);
        return { urls: [], flag, header: defaultHeader, parse: 1 };
    }
}

/* ============================================================================
 * 导出模块
 * ============================================================================ */

module.exports = {
    home,
    category,
    search,
    detail,
    play,
};

// 使用 OmniBox runner
const runner = require("spider_runner");
runner.run(module.exports);
