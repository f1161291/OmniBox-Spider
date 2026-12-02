// @name 追光影视
// @author OmniBox
// @description 追光影视（支持发布页自动获取低延迟域名、CF FlareSolverr 页面级缓存绕过、TMDB 刮削、弹幕与嗅探）
// @dependencies: axios, cheerio, crypto
// @version 1.0.5
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/追光影视.js

/**
 * ============================================================================
 * 追光影视 (https://top1.zgtv.online/)
 * 官方发布页: https://www.4kmovie.site/
 *
 * 环境变量:
 * - ZGTV_HOST: 指定默认站点域名（默认 https://top1.zgtv.online）
 * - ZGTV_PUBLISH_URL: 指定发布页地址（默认 https://www.4kmovie.site/）
 * - ZGTV_FLARESOLVERR_URL / FLARESOLVERR_URL: FlareSolverr 服务地址（可选，用于绕过搜索等 CF 盾）
 * - ZGTV_CF_PAGE_CACHE_TTL: CF 页面缓存 TTL（秒，默认 3600）
 * ============================================================================
 */

const axios = require("axios");
const cheerio = require("cheerio");
const crypto = require("crypto");

let OmniBox;
try {
    OmniBox = require("omnibox_sdk");
} catch (_) {
    OmniBox = {
        log(level, message) {
            console.log(`[${level}] ${message}`);
        },
        async getCache() { return null; },
        async setCache() {},
        async processScraping() {},
        async getScrapeMetadata() { return null; },
        async getDanmakuByFileName() { return []; },
        async sniffVideo() { return null; },
        async addPlayHistory() {},
    };
}

let runner;
try {
    runner = require("spider_runner");
} catch (_) {
    runner = { run() {} };
}

// ========== 全局配置 ==========
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const DEFAULT_HOST = (process.env.ZGTV_HOST || "https://top1.zgtv.online").replace(/\/+$/, "");
const PUBLISH_URL = (process.env.ZGTV_PUBLISH_URL || "https://www.4kmovie.site/").trim();
const FLARESOLVERR_URL = (process.env.ZGTV_FLARESOLVERR_URL || process.env.FLARESOLVERR_URL || "").replace(/\/+$/, "");
const CF_PAGE_CACHE_TTL = parseInt(process.env.ZGTV_CF_PAGE_CACHE_TTL || "3600", 10);
const CF_PAGE_CACHE_PREFIX = "zgtv:cf_page:";
const ACTIVE_HOST_CACHE_KEY = "zgtv:active_host";
const PLAYER_CONFIG_CACHE_KEY = "zgtv:player_config";
const DEFAULT_PARSE_URL = "https://jx.lxyy.club/index.php?url=";

const needsParser = (u) => /(iqiyi\.com|v\.qq\.com|youku\.com|mgtv\.com|bilibili\.com)/.test(String(u || ""));
const isDirectPlayable = (u) => /\.(m3u8|mp4|flv|avi|mkv|mov|webm|ts)(?:\?|#|$)/i.test(String(u || ""));

const FALLBACK_HOSTS = [
    "https://top1.zgtv.online",
    "https://z01.zgtv.online",
    "https://z02.zgtv.online",
    "https://z03.zgtv.online",
    "https://top2.zgtv.online",
    "https://top3.zgtv.online",
];

let currentActiveHost = DEFAULT_HOST;

const DEFAULT_CLASSES = [
    { type_id: "1", type_name: "电影" },
    { type_id: "2", type_name: "电视剧" },
    { type_id: "3", type_name: "综艺" },
    { type_id: "4", type_name: "动漫" },
    { type_id: "47", type_name: "短剧" },
];

// ========== 工具函数 ==========
function logInfo(method, msg) {
    OmniBox.log("info", `[zgtv][${method}] ${msg}`);
}

function logError(method, msg, err) {
    const detail = err ? (err.message || String(err)) : "";
    OmniBox.log("error", `[zgtv][${method}] ${msg}${detail ? " | " + detail : ""}`);
}

function md5(str) {
    return crypto.createHash("md5").update(String(str)).digest("hex");
}

function normalizeUrl(url, baseHost) {
    if (!url) return "";
    if (url.startsWith("//")) return "https:" + url;
    if (url.startsWith("http://") || url.startsWith("https://")) return url;
    const host = (baseHost || currentActiveHost).replace(/\/+$/, "");
    return url.startsWith("/") ? `${host}${url}` : `${host}/${url}`;
}

function isBlockedHtml(html, status) {
    if (status === 403 || status === 503) return true;
    if (!html || typeof html !== "string") return false;
    return html.includes("Just a moment...") || html.includes("challenges.cloudflare.com") || html.includes("cf-browser-verification");
}

// ========== FlareSolverr 页面级缓存 ==========
async function getCachedCfPage(url) {
    try {
        const key = CF_PAGE_CACHE_PREFIX + md5(url);
        const raw = await OmniBox.getCache(key);
        if (!raw) return null;
        return typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch (e) {
        return null;
    }
}

async function setCachedCfPage(url, body, statusCode, headers) {
    try {
        const key = CF_PAGE_CACHE_PREFIX + md5(url);
        await OmniBox.setCache(key, JSON.stringify({ body, statusCode, headers }), CF_PAGE_CACHE_TTL);
        logInfo("cf", `已缓存页面: ${url}, TTL=${CF_PAGE_CACHE_TTL}s`);
    } catch (e) {
        logError("cf", `写入页面缓存失败: ${url}`, e);
    }
}

async function fetchWithFlareSolverr(targetUrl) {
    if (!FLARESOLVERR_URL) return null;
    const start = Date.now();
    try {
        logInfo("cf", `调用 FlareSolverr 绕过: ${targetUrl}`);
        const res = await axios.post(`${FLARESOLVERR_URL}/v1`, {
            cmd: "request.get",
            url: targetUrl,
            maxTimeout: 45000,
        }, { timeout: 50000 });

        const data = res.data || {};
        const sol = data.solution || {};
        if (data.status === "ok" && sol.response) {
            logInfo("cf", `FlareSolverr 成功: status=${sol.status}, len=${sol.response.length}, 耗时=${Date.now() - start}ms`);
            return {
                statusCode: sol.status || 200,
                body: sol.response,
                headers: sol.headers || {},
            };
        }
        logError("cf", `FlareSolverr 返回异常: status=${data.status}, msg=${data.message || ""}`);
        return null;
    } catch (e) {
        logError("cf", `FlareSolverr 请求失败: ${targetUrl}`, e);
        return null;
    }
}

// ========== 发布页动态获取与延迟测速 ==========
async function fetchPublishLines() {
    try {
        logInfo("host", `主域名不可用，从发布页获取线路: ${PUBLISH_URL}`);
        const res = await axios.get(PUBLISH_URL, {
            timeout: 10000,
            headers: { "User-Agent": UA },
        });
        const html = typeof res.data === "string" ? res.data : "";
        const match = html.match(/var\s+lines\s*=\s*(\[[\s\S]*?\]);/);
        if (match) {
            const urls = [];
            const urlRegex = /url\s*:\s*['"](https?:\/\/[^'"]+)['"]/g;
            let m;
            while ((m = urlRegex.exec(match[1])) !== null) {
                urls.push(m[1].replace(/\/+$/, ""));
            }
            if (urls.length > 0) {
                logInfo("host", `发布页解析到 ${urls.length} 条线路: ${urls.join(", ")}`);
                return urls;
            }
        }
    } catch (e) {
        logError("host", "请求发布页失败，使用内置兜底域名列表", e);
    }
    return FALLBACK_HOSTS;
}

async function probeHostLatency(host) {
    const start = Date.now();
    try {
        const res = await axios.get(`${host}/`, {
            timeout: 6000,
            headers: { "User-Agent": UA },
            validateStatus: () => true,
        });
        const ms = Date.now() - start;
        const body = typeof res.data === "string" ? res.data : "";
        if (res.status === 200 && body.length > 2000 && !isBlockedHtml(body, res.status)) {
            return { host, ok: true, ms };
        }
        return { host, ok: false, ms };
    } catch (_) {
        return { host, ok: false, ms: Infinity };
    }
}

async function resolveBestHost(forceRefresh = false) {
    if (!forceRefresh) {
        try {
            const cached = await OmniBox.getCache(ACTIVE_HOST_CACHE_KEY);
            if (cached && typeof cached === "string" && cached.startsWith("http")) {
                currentActiveHost = cached;
                return currentActiveHost;
            }
        } catch (_) {}
    }

    const candidates = await fetchPublishLines();
    const results = await Promise.all(candidates.map(probeHostLatency));
    const reachable = results.filter((r) => r.ok).sort((a, b) => a.ms - b.ms);

    if (reachable.length > 0) {
        currentActiveHost = reachable[0].host;
        logInfo("host", `测速完成，选中最低延迟域名: ${currentActiveHost} (${reachable[0].ms}ms)`);
        try {
            await OmniBox.setCache(ACTIVE_HOST_CACHE_KEY, currentActiveHost, 1800);
        } catch (_) {}
        return currentActiveHost;
    }

    logError("host", "所有发布页线路均不可达，保持当前域名: " + currentActiveHost);
    return currentActiveHost;
}

// ========== 统一 HTTP 请求（含容灾 + CF 绕过） ==========
async function requestHtml(pathOrUrl, options = {}) {
    const isFullUrl = pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://");
    let targetUrl = isFullUrl ? pathOrUrl : normalizeUrl(pathOrUrl, currentActiveHost);

    const doGet = async (url) => {
        return axios.get(url, {
            timeout: options.timeout || 12000,
            headers: {
                "User-Agent": UA,
                "Referer": currentActiveHost + "/",
                ...(options.headers || {}),
            },
            validateStatus: () => true,
        });
    };

    try {
        let res = await doGet(targetUrl);
        let body = typeof res.data === "string" ? res.data : JSON.stringify(res.data || "");

        // 1. 检测 CF 盾
        if (isBlockedHtml(body, res.status)) {
            if (FLARESOLVERR_URL) {
                const cached = await getCachedCfPage(targetUrl);
                if (cached && cached.body) {
                    logInfo("cf", `命中页面缓存: ${targetUrl}`);
                    return cached.body;
                }
                const cfRes = await fetchWithFlareSolverr(targetUrl);
                if (cfRes && cfRes.body && !isBlockedHtml(cfRes.body, cfRes.statusCode)) {
                    await setCachedCfPage(targetUrl, cfRes.body, cfRes.statusCode, cfRes.headers);
                    return cfRes.body;
                }
            }
            throw new Error(`HTTP ${res.status} 被拦截或触发 CF 盾`);
        }

        if (res.status >= 200 && res.status < 400 && body.length > 100) {
            return body;
        }
        throw new Error(`HTTP ${res.status} 响应异常`);
    } catch (err) {
        // 如果是相对路径且主域名失败，尝试从发布页切换最低延迟域名重试一次
        if (!isFullUrl && !options._retriedHost) {
            logError("http", `请求 ${targetUrl} 失败，尝试从发布页切换可用域名`, err);
            const oldHost = currentActiveHost;
            const newHost = await resolveBestHost(true);
            if (newHost && newHost !== oldHost) {
                const retryUrl = normalizeUrl(pathOrUrl, newHost);
                return requestHtml(retryUrl, { ...options, _retriedHost: true });
            }
        }
        throw err;
    }
}

// ========== HTML 解析器 ==========
function parseVodCards($, container) {
    const list = [];
    const seen = new Set();
    const root = container ? $(container) : $.root();

    root.find("a.module-poster-item, a.module-item, .module-card-item").each((_, el) => {
        const $el = $(el);
        const $a = $el.is("a") ? $el : $el.find("a[href*='/voddetail/'], a[href*='/vodplay/']").first();
        const href = $a.attr("href") || "";
        const idMatch = href.match(/\/vod(?:detail|play)\/(\d+)/);
        if (!idMatch) return;
        const vodId = idMatch[1];
        if (seen.has(vodId)) return;
        seen.add(vodId);

        const title = ($el.find(".module-poster-item-title, .module-card-item-title, .module-item-title").text() || $a.attr("title") || "").trim();
        if (!title) return;

        const $img = $el.find("img").first();
        const pic = $img.attr("data-original") || $img.attr("data-src") || $img.attr("src") || "";
        const remarks = ($el.find(".module-item-note, .module-card-item-note").text() || "").trim();

        list.push({
            vod_id: vodId,
            vod_name: title,
            vod_pic: normalizeUrl(pic),
            vod_remarks: remarks,
        });
    });

    return list;
}

// ========== 核心 Handler ==========
async function home(params, context) {
    logInfo("home", `params=${JSON.stringify(params || {})}`);
    try {
        const html = await requestHtml("/");
        const $ = cheerio.load(html);

        // 动态提取导航分类
        const classes = [];
        const classSeen = new Set();
        $("a[href*='/vodtype/']").each((_, el) => {
            const href = $(el).attr("href") || "";
            const m = href.match(/\/vodtype\/(\d+)\.html/);
            const name = $(el).text().trim();
            if (m && name && name.length <= 10 && !classSeen.has(m[1])) {
                classSeen.add(m[1]);
                classes.push({ type_id: m[1], type_name: name });
            }
        });

        const list = parseVodCards($);
        logInfo("home", `分类数=${classes.length || DEFAULT_CLASSES.length}, 推荐数=${list.length}`);

        return {
            class: classes.length > 0 ? classes : DEFAULT_CLASSES,
            list: list.slice(0, 40),
        };
    } catch (e) {
        logError("home", "首页加载失败", e);
        return { class: DEFAULT_CLASSES, list: [] };
    }
}

async function category(params, context) {
    logInfo("category", `params=${JSON.stringify(params || {})}`);
    try {
        const typeId = params.categoryId || params.type_id || "1";
        const page = parseInt(params.page || "1", 10);
        const filters = params.filters || params.extend || params.ext || {};

        const area = filters.area ? encodeURIComponent(filters.area) : "";
        const by = filters.by || filters.sort || "";
        const clazz = filters.class || filters.type ? encodeURIComponent(filters.class || filters.type) : "";
        const lang = filters.lang ? encodeURIComponent(filters.lang) : "";
        const year = filters.year ? encodeURIComponent(filters.year) : "";

        const hasFilter = area || by || clazz || lang || year;
        const path = hasFilter
            ? `/vodshow/${typeId}-${area}-${by}-${clazz}-${lang}----${page}---${year}.html`
            : (page > 1 ? `/vodtype/${typeId}-${page}.html` : `/vodtype/${typeId}.html`);

        logInfo("category", `请求路径: ${path}`);
        const html = await requestHtml(path);
        const $ = cheerio.load(html);
        const list = parseVodCards($);

        logInfo("category", `返回数量=${list.length}`);
        return {
            page,
            pagecount: list.length >= 20 ? page + 1 : page,
            limit: list.length,
            total: list.length * (list.length >= 20 ? page + 1 : page),
            list,
        };
    } catch (e) {
        logError("category", "分类加载失败", e);
        return { page: 1, pagecount: 1, list: [] };
    }
}

async function search(params, context) {
    const keyword = (params.keyword || params.wd || "").trim();
    const page = parseInt(params.page || "1", 10);
    logInfo("search", `keyword=${keyword}, page=${page}`);
    if (!keyword) return { page: 1, pagecount: 1, list: [] };

    try {
        const encoded = encodeURIComponent(keyword);
        const path = page > 1
            ? `/vodsearch/${encoded}----------${page}---.html`
            : `/vodsearch/-------------.html?wd=${encoded}`;

        const html = await requestHtml(path);
        const $ = cheerio.load(html);
        const list = parseVodCards($);

        logInfo("search", `返回数量=${list.length}`);
        return {
            page,
            pagecount: list.length >= 10 ? page + 1 : page,
            list,
        };
    } catch (e) {
        logError("search", `搜索失败: ${keyword}`, e);
        return { page: 1, pagecount: 1, list: [] };
    }
}

async function detail(params, context) {
    const videoId = String(params.videoId || params.id || "").trim();
    logInfo("detail", `videoId=${videoId}`);
    if (!videoId) return { list: [] };

    try {
        const html = await requestHtml(`/voddetail/${videoId}.html`);
        const $ = cheerio.load(html);

        const vodName = ($("h1").first().text() || "").trim();
        const vodPic = normalizeUrl($(".module-info-poster img").first().attr("data-original") || $(".module-info-poster img").first().attr("src") || "");
        const vodContent = ($(".module-info-introduction-content").text() || "").trim();

        const tabNames = [];
        $(".module-tab-item").each((_, el) => {
            const $el = $(el);
            const name = ($el.attr("data-dropdown-value") || $el.find("span").first().text() || $el.text() || "").trim();
            if (name && name !== "选择播放源") tabNames.push(name);
        });

        const playSources = [];
        const scrapeCandidates = [];

        $(".module-play-list-content").each((idx, listEl) => {
            const lineName = tabNames[idx] || `线路${idx + 1}`;
            const episodes = [];
            $(listEl).find("a[href*='/vodplay/']").each((epIdx, aEl) => {
                const $a = $(aEl);
                const epName = ($a.text() || "").trim() || `第${epIdx + 1}集`;
                const href = $a.attr("href") || "";
                const fid = `${videoId}#${lineName}#${epIdx + 1}`;
                const meta = { sid: videoId, fid, v: vodName, e: epName, line: lineName };
                const playId = `${href}|||${Buffer.from(JSON.stringify(meta)).toString("base64")}`;

                episodes.push({ name: epName, playId, _fid: fid });
                scrapeCandidates.push({
                    fid,
                    file_id: fid,
                    file_name: epName,
                    name: epName,
                    format_type: "video",
                });
            });

            if (episodes.length > 0) {
                playSources.push({ name: lineName, episodes });
            }
        });

        // 统一刮削回填
        let scrapeData = null;
        if (scrapeCandidates.length > 0 && vodName && typeof OmniBox.processScraping === "function" && typeof OmniBox.getScrapeMetadata === "function") {
            try {
                await OmniBox.processScraping(videoId, vodName, vodName, scrapeCandidates);
                scrapeData = await OmniBox.getScrapeMetadata(videoId);
            } catch (se) {
                logError("detail", "刮削失败，降级使用原始信息", se);
            }
        }

        const mappings = (scrapeData && Array.isArray(scrapeData.videoMappings)) ? scrapeData.videoMappings : [];
        if (mappings.length > 0) {
            const mapByFid = new Map(mappings.map((m) => [m.fileId, m]));
            for (const src of playSources) {
                for (const ep of src.episodes) {
                    const hit = mapByFid.get(ep._fid);
                    if (hit && hit.episodeName) ep.name = hit.episodeName;
                    delete ep._fid;
                }
            }
        } else {
            for (const src of playSources) {
                for (const ep of src.episodes) delete ep._fid;
            }
        }

        logInfo("detail", `片名=${vodName}, 线路数=${playSources.length}`);
        return {
            list: [{
                vod_id: videoId,
                vod_name: (scrapeData && scrapeData.title) || vodName,
                vod_pic: (scrapeData && scrapeData.posterPath) ? `https://image.tmdb.org/t/p/w500${scrapeData.posterPath}` : vodPic,
                vod_content: (scrapeData && scrapeData.overview) || vodContent,
                vod_play_sources: playSources,
            }],
        };
    } catch (e) {
        logError("detail", `详情解析失败: ${videoId}`, e);
        return { list: [] };
    }
}

async function getParseBaseByFrom(from) {
    if (!from) return DEFAULT_PARSE_URL;
    try {
        let jsText = null;
        try {
            jsText = await OmniBox.getCache(PLAYER_CONFIG_CACHE_KEY);
        } catch (_) {}

        if (!jsText || typeof jsText !== "string") {
            jsText = await requestHtml("/static/js/playerconfig.js");
            if (jsText && jsText.includes("player_list")) {
                try {
                    await OmniBox.setCache(PLAYER_CONFIG_CACHE_KEY, jsText, 3600);
                } catch (_) {}
            }
        }
        if (jsText) {
            const escapedFrom = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const re = new RegExp(`"${escapedFrom}"\\s*:\\s*\\{[^}]*"parse"\\s*:\\s*"([^"]+)"`);
            const m = jsText.match(re);
            if (m && m[1]) {
                return m[1].replace(/\\\//g, "/");
            }
        }
    } catch (e) {
        logError("play", `获取 playerconfig.js 失败，使用默认解析`, e);
    }
    return DEFAULT_PARSE_URL;
}

async function play(params, context) {
    const rawPlayId = String(params.playId || params.id || "").trim();
    logInfo("play", `playId=${rawPlayId.slice(0, 80)}`);

    let playPath = rawPlayId;
    let meta = {};
    if (rawPlayId.includes("|||")) {
        const [p, b64] = rawPlayId.split("|||");
        playPath = p;
        try {
            meta = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
        } catch (_) {}
    }

    const playHeaders = {
        "User-Agent": UA,
        "Referer": currentActiveHost + "/",
    };

    try {
        const playInfoPromise = (async () => {
            const html = await requestHtml(playPath);
            const m = html.match(/var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
            if (!m) throw new Error("未找到 player_aaaa");
            const playerObj = JSON.parse(m[1]);
            let mediaUrl = playerObj.url || "";
            if (playerObj.encrypt === 1) {
                mediaUrl = unescape(mediaUrl);
            } else if (playerObj.encrypt === 2) {
                mediaUrl = unescape(Buffer.from(mediaUrl, "base64").toString("utf8"));
            }
            return { mediaUrl, playerObj, flag: playerObj.from || "追光" };
        })();

        const metadataPromise = (async () => {
            if (!meta.sid) return { danmaku: [] };
            let scrapeData = null;
            if (typeof OmniBox.getScrapeMetadata === "function") {
                scrapeData = await OmniBox.getScrapeMetadata(meta.sid);
            }
            const searchName = (scrapeData && scrapeData.title) ? `${scrapeData.title} ${meta.e || ""}`.trim() : `${meta.v || ""} ${meta.e || ""}`.trim();
            const danmaku = (searchName && typeof OmniBox.getDanmakuByFileName === "function")
                ? await OmniBox.getDanmakuByFileName(searchName)
                : [];
            return { danmaku: danmaku || [] };
        })();

        const [playRes, metaRes] = await Promise.allSettled([playInfoPromise, metadataPromise]);
        if (playRes.status !== "fulfilled" || !playRes.value.mediaUrl) {
            throw new Error(playRes.reason ? playRes.reason.message : "未解析到播放地址");
        }

        const { mediaUrl, flag } = playRes.value;
        const danmaku = (metaRes.status === "fulfilled" && metaRes.value.danmaku) ? metaRes.value.danmaku : [];

        // 异步写播放记录
        if (meta.sid && meta.v && typeof OmniBox.addPlayHistory === "function") {
            OmniBox.addPlayHistory({
                vodId: meta.sid,
                vodName: meta.v,
                episodeName: meta.e || "",
                playId: rawPlayId,
            }).then(() => logInfo("play", "播放记录添加成功"))
              .catch((err) => logError("play", "播放记录添加失败", err));
        }

        const isDirectMedia = /\.(m3u8|mp4|flv|mkv)(\?|$)/i.test(mediaUrl);
        if (isDirectMedia) {
            logInfo("play", `直链返回: ${mediaUrl}`);
            return {
                urls: [{ name: meta.line || flag, url: mediaUrl }],
                flag,
                header: playHeaders,
                parse: 0,
                danmaku,
            };
        }

        // 非直链时，从 playerconfig.js 获取真实解析接口
        const parseBase = await getParseBaseByFrom(flag);
        const mediaUrl = playerObj.url || "";
        let finalUrl = mediaUrl;
        let parseFlag = 0;
        let playHeader = playHeaders;

        // 1. 如果已经是 HTTP URL
        if (isHttpUrl(mediaUrl)) {
            finalUrl = mediaUrl;
            parseFlag = needsParser(mediaUrl) ? 1 : 0;
            logInfo("play", `直连 URL: ${finalUrl.substring(0, 80)}...`);
        }
        // 2. 如果是加密 URL，解码
        else if (playerObj.encrypt === 1 || playerObj.encrypt === 2) {
            const decoded = unescape(Buffer.from(mediaUrl, "base64").toString("utf8"));
            if (decoded && isHttpUrl(decoded)) {
                finalUrl = decoded;
                parseFlag = needsParser(decoded) ? 1 : 0;
                logInfo("play", `解码成功: ${finalUrl.substring(0, 80)}...`);
            } else {
                logError("play", `解码失败`, new Error(`无法解码: ${mediaUrl}`));
                return { urls: [{ name: "追光影视", url: "" }], parse: 0, header: playHeaders };
            }
        }

        // 3. 非直链尝试嗅探真实视频地址（仅当不是已知需解析站点时）
        if (isHttpUrl(finalUrl) && !isDirectPlayable(finalUrl) && !needsParser(finalUrl)) {
            const sniffTarget = normalizeUrl(playPath);
            logInfo("play", `尝试嗅探播放页: ${sniffTarget}`);
            if (typeof OmniBox.sniffVideo === "function") {
                try {
                    const sniffed = await OmniBox.sniffVideo(sniffTarget, playHeaders);
                    if (sniffed && sniffed.url) {
                        finalUrl = sniffed.url;
                        playHeader = sniffed.headers || playHeaders;
                        parseFlag = 0;
                        logInfo("play", `嗅探成功: ${finalUrl.substring(0, 80)}...`);
                    } else if (!needsParser(finalUrl)) {
                        parseFlag = 1;
                    }
                } catch (sniffError) {
                    logError("play", "嗅探失败", sniffError);
                    if (!needsParser(finalUrl)) {
                        parseFlag = 1;
                    }
                }
            }
        } else if (needsParser(finalUrl)) {
            // 已知需解析站点，直接返回原始 URL 让客户端解析
            parseFlag = 1;
            logInfo("play", `已知解析站点，返回原始 URL 给客户端解析: ${finalUrl.substring(0, 80)}...`);
        }

        // 异步写播放记录
        if (meta.sid && meta.v && typeof OmniBox.addPlayHistory === "function") {
            OmniBox.addPlayHistory({
                vodId: meta.sid,
                vodName: meta.v,
                episodeName: meta.e || "",
                playId: rawPlayId,
            }).then(() => logInfo("play", "播放记录添加成功"))
              .catch((err) => logError("play", "播放记录添加失败", err));
        }

        // 弹幕
        const danmakuPromise = (async () => {
            if (!meta.sid) return [];
            let scrapeData = null;
            if (typeof OmniBox.getScrapeMetadata === "function") {
                scrapeData = await OmniBox.getScrapeMetadata(meta.sid);
            }
            const searchName = (scrapeData && scrapeData.title) ? `${scrapeData.title} ${meta.e || ""}`.trim() : `${meta.v || ""} ${meta.e || ""}`.trim();
            const danmaku = (searchName && typeof OmniBox.getDanmakuByFileName === "function")
                ? await OmniBox.getDanmakuByFileName(searchName)
                : [];
            return danmaku || [];
        })();

        const danmaku = await danmakuPromise;

        return {
            urls: [{ name: meta.line || flag, url: finalUrl }],
            flag,
            header: playHeader,
            parse: parseFlag,
            danmaku,
        };
    } catch (e) {
        logError("play", "播放解析失败", e);
        return { urls: [{ name: "追光影视", url: "" }], parse: 0, header: playHeaders };
    }
}

module.exports = { home, category, search, detail, play };
runner.run(module.exports);
