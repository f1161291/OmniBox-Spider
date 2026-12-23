// @name 瓜子APP
// @author 
// @description 刮削：支持，弹幕：支持，嗅探：支持
// @version 2.3.0
// @dependencies: axios
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/瓜子.js

/**
 * ============================================================================
 * 瓜子APP - OmniBox 爬虫脚本（v2.3.0 · 网页端元数据 + 双线路播放 + 代理/转发兜底）
 * ============================================================================
 *
 * 架构：
 *   - 首页/分类/搜索/详情：官方网页端 /Pc 接口（haiwaiapi.1fc8ab0.com 等）
 *     AES-128-CBC(hex) 加密、无需 token，稳定可用。
 *   - 播放：同时准备两条线路的候选直链，探测后按可用性排序返回：
 *       1) 网页线（海外 CDN77 wjm.eny7kg.com，优先）
 *          来自 /Pc/Resource/GetOnePlayList，浏览器 UA + Origin: https://gz360.tv
 *          （官网 <meta name="referrer" content="no-referrer">，默认不带 Referer）
 *       2) APP 线（国内网宿 CDN vd.wmvbo.com）
 *          走 App 接口 api.anctjd.com 的 VurlDetail/showOne，
 *          需要动态设备 token（signUp/signIn/refresh），
 *          播放头：User-Agent: okhttp/3.12.0 + Referer: http://WJiZxLXA2.com/
 *   说明：两条 CDN 均按出口 IP 做风控。探测支持 GUAZI_PROXY（或 HTTPS_PROXY）
 *         CONNECT 代理；若宿主出口被 403，可配置 GUAZI_STREAM_RELAY 指向自有
 *         海外转发/Nginx 反代，脚本会自动组装「转发线」并探测优先返回；
 *         全部失败时回退 parse=1 嗅探。
 *   - 兼容：播放 ID 既支持 gzweb:<直链>，也支持旧版 detail 缓存的
 *     `vod_d_id=..&vurl_id=..` 参数串（自动回查两条线路）。
 * ============================================================================
 */

const OmniBox = require("omnibox_sdk");
const crypto = require("crypto");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const https = require("https");
const tls = require("tls");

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
        : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";
// 官网页面带 <meta name="referrer" content="no-referrer">，默认不带 Referer；
// 如需强制添加，可显式设置 GUAZI_PLAY_REFERER
const PLAY_REFERER = process.env.GUAZI_PLAY_REFERER !== undefined ? process.env.GUAZI_PLAY_REFERER : "";

// 可选：探测直链时使用的 HTTP CONNECT 代理，例如 http://192.168.0.103:7893
const PROXY_URL = (
    process.env.GUAZI_PROXY ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    ""
).trim();

// 可选：海外/可用网络转发代理。支持 {url} 占位符或自动追加编码后的直链，例如：
//   GUAZI_STREAM_RELAY="https://my-relay.example.com/proxy?url={url}"
//   GUAZI_STREAM_RELAY="https://my-relay.example.com/proxy?url="
const STREAM_RELAY = (process.env.GUAZI_STREAM_RELAY || "").trim();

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
 * APP 线（/App 接口，动态 token + RSA/AES 签名）—— 仅用于取 APP 线直链
 * ============================================================================ */

const APP_API_HOSTS = [
    "https://api.anctjd.com",
    "https://api.nstpsw.com",
    "https://sdapi.gkfun2x.com",
    "https://apinew.uozvr.com",
];

const APP_AES_KEY = "OITxa5OqAYjhswxx";
const APP_AES_IV = "rCMNwZASNBKZ8mXV";
const APP_DEVICE_OLD_KEY = "aLFBMWpxBrIDAD1Si/KVvm41";
const APP_RSA_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDUM5+/y8sPsWkd1/RQS64X259E
UwxFXFE5HlA65MqrxnPs0JqoSRojSDy5QhwvROlaD6TwRQHKMY2OAZ6SnQeUJsCh
TEFIR9qUkwrs3/MVUMxjsv6JS6Oe/juclyJGTgVmDhB55EafXsD0SQYVj/QXXsxR
6ewR5E2kL52yAAD4yQIDAQAB
-----END PUBLIC KEY-----`;
const APP_RSA_PRIVATE_KEY = `-----BEGIN PRIVATE KEY-----
MIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAwggJcAgEAAoGAe6hKrWLi1zQmjTT1
ozbE4QdFeJGNxubxld6GrFGximxfMsMB6BpJhpcTouAqywAFppiKetUBBbXwYsYU
1wNr648XVmPmCMCy4rY8vdliFnbMUj086DU6Z+/oXBdWU3/b1G0DN3E9wULRSwcK
ZT3wj/cCI1vsCm3gj2R5SqkA9Y0CAwEAAQKBgAJH+4CxV0/zBVcLiBCHvSANm0l7
HetybTh/j2p0Y1sTXro4ALwAaCTUeqdBjWiLSo9lNwDHFyq8zX90+gNxa7c5EqcW
V9FmlVXr8VhfBzcZo1nXeNdXFT7tQ2yah/odtdcx+vRMSGJd1t/5k5bDd9wAvYdI
DblMAg+wiKKZ5KcdAkEA1cCakEN4NexkF5tHPRrR6XOY/XHfkqXxEhMqmNbB9U34
saTJnLWIHC8IXys6Qmzz30TtzCjuOqKRRy+FMM4TdwJBAJQZFPjsGC+RqcG5UvVM
iMPhnwe/bXEehShK86yJK/g/UiKrO87h3aEu5gcJqBygTq3BBBoH2md3pr/W+hUM
WBsCQQChfhTIrdDinKi6lRxrdBnn0Ohjg2cwuqK5zzU9p/N+S9x7Ck8wUI53DKm8
jUJE8WAG7WLj/oCOWEh+ic6NIwTdAkEAj0X8nhx6AXsgCYRql1klbqtVmL8+95KZ
K7PnLWG/IfjQUy3pPGoSaZ7fdquG8bq8oyf5+dzjE/oTXcByS+6XRQJAP/5ciy1b
L3NhUhsaOVy55MHXnPjdcTX0FaLi+ybXZIfIQ2P4rb19mVq1feMbCXhz+L1rG8oa
t5lYKfpe8k83ZA==
-----END PRIVATE KEY-----`;

// 真机抓包：APP 播放器只带 okhttp UA + Referer，不带 Origin/Cookie
const APP_PLAY_UA = process.env.GUAZI_APP_UA !== undefined ? process.env.GUAZI_APP_UA : "okhttp/3.12.0";
const APP_PLAY_REFERER =
    process.env.GUAZI_APP_REFERER !== undefined ? process.env.GUAZI_APP_REFERER : "http://WJiZxLXA2.com/";
const APP_AUTH_FILE = process.env.GUAZI_AUTH_FILE || path.join(os.tmpdir(), "guazi_auth.json");
const APP_TOKEN_REFRESH_TTL = 10 * 60 * 1000;
const APP_HOST_COOLDOWN = 5 * 60 * 1000;
const APP_DISABLED = process.env.GUAZI_DISABLE_APP_LINE === "1";

const APP_PATHS = {
    SIGN_UP: "/App/Authentication/Device/signUp",
    SIGN_IN: "/App/Authentication/Device/signIn",
    REFRESH: "/App/Authentication/Authenticator/refresh",
    VURL_DETAIL: "/App/Resource/VurlDetail/showOne",
};

const appState = {
    apiHost: APP_API_HOSTS[0],
    token: "",
    tokenId: "",
    deviceId: "",
    deviceKey: "",
    registered: false,
    tokenReady: false,
    tokenRefreshedAt: 0,
    badHosts: new Map(),
    tokenInFlight: null,
};

function appMd5Upper(value) {
    return crypto.createHash("md5").update(String(value)).digest("hex").toUpperCase();
}

function appAesEncryptHex(text, key = APP_AES_KEY, iv = APP_AES_IV) {
    const cipher = crypto.createCipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
    cipher.setAutoPadding(true);
    return Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]).toString("hex").toUpperCase();
}

function appAesDecryptHex(hexText, key, iv) {
    const decipher = crypto.createDecipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
    decipher.setAutoPadding(true);
    return Buffer.concat([
        decipher.update(Buffer.from(String(hexText || ""), "hex")),
        decipher.final(),
    ]).toString("utf8");
}

function appRsaEncrypt(data) {
    return crypto
        .publicEncrypt(
            { key: APP_RSA_PUBLIC_KEY, padding: crypto.constants.RSA_PKCS1_PADDING },
            Buffer.from(String(data), "utf8")
        )
        .toString("base64");
}

function appRsaDecrypt(encryptedText) {
    const encrypted = Buffer.from(String(encryptedText || ""), "base64");
    try {
        return crypto
            .privateDecrypt({ key: APP_RSA_PRIVATE_KEY, padding: crypto.constants.RSA_PKCS1_PADDING }, encrypted)
            .toString("utf8");
    } catch (error) {
        if (!crypto.constants.RSA_NO_PADDING) throw error;
    }
    const raw = crypto.privateDecrypt({ key: APP_RSA_PRIVATE_KEY, padding: crypto.constants.RSA_NO_PADDING }, encrypted);
    if (raw[0] !== 0x00 || raw[1] !== 0x02) throw new Error("响应密钥 RSA padding 不匹配");
    const split = raw.indexOf(0x00, 2);
    if (split < 10) throw new Error("响应密钥 RSA padding 无效");
    return raw.slice(split + 1).toString("utf8");
}

function appLoadAuth() {
    try {
        if (fs.existsSync(APP_AUTH_FILE)) {
            const data = JSON.parse(fs.readFileSync(APP_AUTH_FILE, "utf8"));
            appState.token = String(data.token || "");
            appState.tokenId = String(data.tokenId || data.token_id || "");
            appState.deviceId = String(data.deviceId || data.device_id || "");
            appState.deviceKey = String(data.deviceKey || data.device_key || "");
            appState.registered = !!data.registered || !!appState.token;
            appState.tokenRefreshedAt = Number(data.refreshedAt || 0);
        }
    } catch {}
    if (appState.deviceId && appState.deviceKey) return;
    appState.deviceId = String(864150060000000 + Math.floor(Math.random() * 10000));
    appState.deviceKey = crypto.randomBytes(20).toString("hex").toUpperCase();
    appState.token = "";
    appState.tokenId = "";
    appState.registered = false;
    appState.tokenRefreshedAt = 0;
    appSaveAuth();
}

function appSaveAuth() {
    try {
        fs.writeFileSync(
            APP_AUTH_FILE,
            JSON.stringify(
                {
                    token: appState.token,
                    tokenId: appState.tokenId,
                    deviceId: appState.deviceId,
                    deviceKey: appState.deviceKey,
                    registered: appState.registered,
                    refreshedAt: appState.tokenRefreshedAt,
                },
                null,
                2
            )
        );
    } catch (e) {
        logWarn(`保存 App 认证信息失败: ${e.message}`);
    }
}

function appHeaders() {
    return {
        "User-Agent": APP_PLAY_UA,
        code: "GZ0369",
        deviceId: appState.deviceId || "",
        lang: "zh_cn",
        "Cache-Control": "no-cache",
        "Content-Type": "application/x-www-form-urlencoded",
        Version: "2604028",
        PackageName: "com.ae06aebdbb.y286327f5a.ofe849883320260517",
        Ver: "3.0.3.2",
        "api-ver": "3.0.3.2",
    };
}

function appMarkBadHost(host, reason) {
    if (!host) return;
    appState.badHosts.set(host, Date.now() + APP_HOST_COOLDOWN);
    if (appState.apiHost === host) appState.apiHost = "";
    logWarn(`App 接口域名不可用，切换备用域名: ${host} (${reason})`);
}

function appGetCandidateHosts() {
    const now = Date.now();
    for (const [host, until] of appState.badHosts.entries()) {
        if (until <= now) appState.badHosts.delete(host);
    }
    const list = [];
    if (appState.apiHost && !appState.badHosts.has(appState.apiHost)) list.push(appState.apiHost);
    for (const host of APP_API_HOSTS) {
        if (!appState.badHosts.has(host) && !list.includes(host)) list.push(host);
    }
    return list.length > 0 ? list : [APP_API_HOSTS[0]];
}

function appApplyAuth(result = {}) {
    const newToken = String(result.token || "");
    if (!newToken) throw new Error(`Token 获取失败: ${JSON.stringify(result)}`);
    appState.token = newToken;
    const newTokenId = String(result.app_user_id || result.token_id || "");
    if (newTokenId) appState.tokenId = newTokenId;
    appState.tokenRefreshedAt = Date.now();
    appSaveAuth();
}

async function appPostToHost(host, apiPath, body) {
    const res = await client.post(`${host}${apiPath}`, body, {
        headers: appHeaders(),
        timeout: 12000,
        validateStatus: () => true,
        responseType: "text",
        transformResponse: [(d) => d],
    });
    if (res.status < 200 || res.status >= 400) {
        throw new Error(`HTTP ${res.status} ${apiPath}`);
    }
    let response;
    try {
        response = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
    } catch (e) {
        throw new Error(`非 JSON 响应(域名可能被劫持): ${host}${apiPath}`);
    }
    if (!response || typeof response !== "object" || response.code == null) {
        throw new Error(`无效 API 响应结构: ${host}${apiPath}`);
    }
    return response;
}

async function appRawApiRequest(apiPath, params = {}, retry = 0) {
    const authPath = String(apiPath).startsWith("/App/Authentication/");
    if (!authPath) await appEnsureToken();

    const requestParams = { ...(params || {}) };
    if (Object.prototype.hasOwnProperty.call(requestParams, "token")) requestParams.token = appState.token;
    if (Object.prototype.hasOwnProperty.call(requestParams, "token_id")) requestParams.token_id = appState.tokenId;

    const jsonParams = JSON.stringify(requestParams).replace(/[^\x00-\x7F]/g, (char) => {
        return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
    });
    const requestKey = appAesEncryptHex(jsonParams);
    const time = String(Math.floor(Date.now() / 1000));
    const keys = appRsaEncrypt(JSON.stringify({ iv: APP_AES_IV, key: APP_AES_KEY }));
    const tokenForSign = appState.token || "";
    const signStr =
        `token_id=,token=${tokenForSign},phone_type=1,request_key=${requestKey}` +
        `,app_id=1,time=${time},keys=${keys}*&zvdvdvddbfikkkumtmdwqppp?|4Y!s!2br`;
    const signature = appMd5Upper(signStr);

    const body = new URLSearchParams({
        token: tokenForSign,
        token_id: "",
        phone_type: "1",
        time,
        phone_model: "xiaomi-25031",
        keys,
        request_key: requestKey,
        signature,
        app_id: "1",
        ad_version: "1",
    }).toString();

    const hosts = appGetCandidateHosts();
    let lastError = null;
    for (let i = 0; i < hosts.length; i++) {
        const host = hosts[i];
        let response;
        try {
            response = await appPostToHost(host, apiPath, body);
        } catch (e) {
            lastError = e;
            appMarkBadHost(host, (e && e.message) || String(e));
            continue;
        }

        appState.apiHost = host;
        appState.badHosts.delete(host);

        if (response.code != null && Number(response.code) !== 200) {
            if (retry < 1 && !authPath) {
                appState.tokenReady = false;
                await appEnsureToken(true);
                return appRawApiRequest(apiPath, params, retry + 1);
            }
            throw new Error(`App 接口返回失败: ${JSON.stringify(response).slice(0, 160)}`);
        }

        let result;
        try {
            const encryptedData = response.data || {};
            if (!encryptedData.keys || !encryptedData.response_key) {
                throw new Error(`App 接口返回缺少加密数据: ${apiPath}`);
            }
            const keyInfo = JSON.parse(appRsaDecrypt(encryptedData.keys));
            const decrypted = appAesDecryptHex(encryptedData.response_key, keyInfo.key, keyInfo.iv);
            result = JSON.parse(decrypted);
        } catch (e) {
            lastError = e;
            appMarkBadHost(host, `解密失败: ${e.message}`);
            continue;
        }
        logInfo("App API请求成功", { path: apiPath, host });
        return result;
    }
    throw lastError || new Error(`所有 App 接口域名均不可用: ${apiPath}`);
}

async function appSignUp() {
    const result = await appRawApiRequest(APP_PATHS.SIGN_UP, {
        new_key: appState.deviceKey,
        old_key: APP_DEVICE_OLD_KEY,
        phone_type: 1,
        code: "",
    });
    appApplyAuth(result);
    appState.registered = true;
    appSaveAuth();
}

async function appSignIn() {
    const result = await appRawApiRequest(APP_PATHS.SIGN_IN, {
        new_key: appState.deviceKey,
        old_key: APP_DEVICE_OLD_KEY,
    });
    appApplyAuth(result);
}

async function appEnsureToken(force = false) {
    if (!force && appState.tokenReady && appState.token) return;
    if (appState.tokenInFlight) {
        await appState.tokenInFlight.catch(() => {});
        if (!force && appState.tokenReady && appState.token) return;
    }
    const run = async () => {
        appLoadAuth();
        if (!appState.token) {
            if (appState.registered) {
                await appSignIn();
            } else {
                try {
                    await appSignUp();
                } catch (e) {
                    logWarn(`App 设备注册失败，回退设备登录: ${e.message}`);
                    await appSignIn();
                }
            }
        }
        if (force || !appState.tokenRefreshedAt || Date.now() - appState.tokenRefreshedAt >= APP_TOKEN_REFRESH_TTL) {
            try {
                appApplyAuth(await appRawApiRequest(APP_PATHS.REFRESH, {}));
            } catch (error) {
                logWarn(`App Token 刷新失败，回退设备登录: ${error.message}`);
                await appSignIn();
            }
        }
        appState.tokenReady = true;
    };
    appState.tokenInFlight = run().finally(() => {
        appState.tokenInFlight = null;
    });
    return appState.tokenInFlight;
}

/**
 * 取 APP 线播放直链（vd.wmvbo.com）
 */
async function appShowPlayUrl(vodId, vurlId, resolution = "1080", type = "play") {
    const result = await appRawApiRequest(APP_PATHS.VURL_DETAIL, {
        vod_d_id: String(vodId),
        vurl_id: String(vurlId),
        domain_type: "8",
        resolution: String(resolution || "1080"),
        type: type || "play",
    });
    const url = result && result.url ? String(result.url) : "";
    if (!/^https?:\/\//i.test(url)) throw new Error("App 接口未返回播放直链");
    // VIP 未解锁 / 风控时 App 接口会返回通用 44 秒宣传片，不能当正片返回
    const isPreview = /wanglaoshi\.xn--fiqs8s\/hls\/index\.m3u8/i.test(url) || /\/hls\/index\.m3u8(?:\?|$)/i.test(url);
    return { url, state: result.state || "", vip: result.vip || "", isPreview };
}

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
                vurlId: u.vurl_id != null ? String(u.vurl_id) : "",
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
                            vurlId: "",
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
                            n: vodIdRaw,
                            u: ep.vurlId || "",
                            r: ep.resolution || "",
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

function makeWebPlayHeader() {
    const header = { "User-Agent": PLAY_UA };
    if (PLAY_REFERER) header.Referer = PLAY_REFERER;
    header.Origin = WEB_ORIGIN;
    return header;
}

function makeAppPlayHeader() {
    const header = { "User-Agent": APP_PLAY_UA };
    if (APP_PLAY_REFERER) header.Referer = APP_PLAY_REFERER;
    return header;
}

function hostOf(url) {
    return String(url || "").replace(/^https?:\/\/([^/]+).*$/, "$1");
}

/** 用 GUAZI_STREAM_RELAY 组装转发地址 */
function buildRelayUrl(rawUrl) {
    if (!STREAM_RELAY || !/^https?:\/\//i.test(String(rawUrl || ""))) return "";
    if (STREAM_RELAY.includes("{url}")) {
        return STREAM_RELAY.replace(/\{url\}/g, encodeURIComponent(rawUrl));
    }
    if (/[?&][^?&=]*=$/.test(STREAM_RELAY)) {
        return STREAM_RELAY + encodeURIComponent(rawUrl);
    }
    return STREAM_RELAY.replace(/\/$/, "") + "/" + rawUrl.replace(/^https?:\/\//i, "");
}

/** 解析旧版 detail 缓存的 playId 参数串：vod_d_id=..&vurl_id=..&resolution=..&type=.. */
function parseLegacyPlayParams(raw) {
    const text = String(raw || "");
    if (!/vod_d_id=/.test(text) || !/vurl_id=/.test(text)) return null;
    const out = {};
    text.split("&").forEach((pair) => {
        const i = pair.indexOf("=");
        if (i > 0) out[pair.slice(0, i)] = pair.slice(i + 1);
    });
    if (!out.vod_d_id || !out.vurl_id) return null;
    return {
        vodId: out.vod_d_id,
        vurlId: out.vurl_id,
        resolution: out.resolution || "1080",
        type: out.type || "play",
    };
}

/** 基于 Node 内置模块构造 HTTP CONNECT 代理 Agent（无需第三方依赖） */
function makeProxyAgents(proxyUrl) {
    let p;
    try {
        p = new URL(proxyUrl);
    } catch (e) {
        return null;
    }
    if (!p.hostname || !p.port) return null;
    const connect = (opts, cb) => {
        const targetHost = String(opts.host || "").replace(/:\d+$/, "");
        const targetPort = Number(opts.port || (opts.secureEndpoint ? 443 : 80));
        const isTls = opts.secureEndpoint !== undefined ? opts.secureEndpoint : targetPort === 443;
        const req = http.request({
            host: p.hostname,
            port: Number(p.port),
            method: "CONNECT",
            path: `${targetHost}:${targetPort}`,
            headers: { Host: `${targetHost}:${targetPort}` },
            timeout: 8000,
        });
        req.on("connect", (res, socket) => {
            if (res.statusCode !== 200) {
                socket.destroy();
                return cb(new Error(`代理 CONNECT ${res.statusCode}`));
            }
            if (isTls) {
                cb(null, tls.connect({ socket, servername: opts.servername || targetHost }));
            } else {
                cb(null, socket);
            }
        });
        req.on("timeout", () => req.destroy(new Error("代理连接超时")));
        req.on("error", cb);
        req.end();
    };
    class ProxyHttpsAgent extends https.Agent {
        createConnection(options, cb) {
            return connect(options, cb);
        }
    }
    class ProxyHttpAgent extends http.Agent {
        createConnection(options, cb) {
            return connect(options, cb);
        }
    }
    return {
        httpsAgent: new ProxyHttpsAgent(),
        httpAgent: new ProxyHttpAgent(),
    };
}

const PROXY_AGENTS = PROXY_URL ? makeProxyAgents(PROXY_URL) : null;

/**
 * 用极小 Range 请求验证候选直链是否可播
 */
async function probeCandidate(cand) {
    const started = Date.now();
    // 本地代理偶发 connection reset，网络错误时最多重试一次
    const attempts = PROXY_AGENTS ? 2 : 1;
    let last = null;
    for (let i = 0; i < attempts; i++) {
        try {
            const res = await axios.get(cand.url, {
                headers: { ...cand.header, Range: "bytes=0-255" },
                timeout: 7000,
                maxRedirects: 5,
                validateStatus: () => true,
                responseType: "text",
                transformResponse: [(d) => d],
                ...(PROXY_AGENTS || {}),
            });
            const body = typeof res.data === "string" ? res.data : "";
            const ok = (res.status === 200 || res.status === 206) && body.includes("#EXTM3U");
            last = {
                ...cand,
                status: res.status,
                ct: (res.headers && res.headers["content-type"]) || "",
                ok,
                ms: Date.now() - started,
            };
            if (ok || res.status !== 0) return last;
        } catch (e) {
            last = { ...cand, status: 0, ct: "", ok: false, error: e.message, ms: Date.now() - started };
        }
    }
    return last || { ...cand, status: 0, ct: "", ok: false, ms: Date.now() - started };
}

/**
 * 获取播放地址
 */
async function play(params, context) {
    let playId = params.playId || "";
    const flag = params.flag || "play";
    const defaultHeader = makeAppPlayHeader();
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

        let webUrl = "";
        let vodId = playMeta.n != null ? String(playMeta.n) : "";
        let vurlId = playMeta.u != null ? String(playMeta.u) : "";
        let resolution = playMeta.r || "1080";
        let playType = "play";

        if (mainPlayId.startsWith("gzweb:")) {
            webUrl = decodeURIComponent(mainPlayId.slice("gzweb:".length));
        } else if (/^https?:\/\//i.test(mainPlayId)) {
            // 兼容宿主直接回传原始直链
            webUrl = mainPlayId;
        } else {
            const legacy = parseLegacyPlayParams(mainPlayId);
            if (legacy) {
                vodId = legacy.vodId;
                vurlId = legacy.vurlId;
                resolution = legacy.resolution;
                playType = legacy.type;
                logInfo("兼容旧版 playId 参数", { vodId, vurlId, resolution, playType });
            } else {
                logError("播放地址ID格式不识别（非 gzweb: 或 vod_d_id/vurl_id 参数）", new Error(String(mainPlayId).slice(0, 60)));
                return { urls: [], flag, header: defaultHeader, parse: 1 };
            }
        }

        /* ---------- 组装候选线路 ---------- */
        const candidates = [];

        // 线路一：APP 线（国内网宿 CDN vd.wmvbo.com，okhttp 头）
        if (!APP_DISABLED && vodId && vurlId) {
            try {
                const appLine = await appShowPlayUrl(vodId, vurlId, resolution, playType);
                if (/^https?:\/\//i.test(appLine.url)) {
                    candidates.push({
                        name: appLine.isPreview ? "APP预览线" : "APP线",
                        url: appLine.url,
                        header: makeAppPlayHeader(),
                        source: "app",
                        isPreview: Boolean(appLine.isPreview),
                        priority: appLine.isPreview ? 3 : 1,
                    });
                }
            } catch (e) {
                logWarn(`APP 线直链获取失败: ${e.message}`);
            }
        }

        // 线路二：网页线（海外 CDN77 wjm.eny7kg.com，浏览器头）
        // 旧版 playId 没有直链时，按 vod_id + vurl_id 回查 /Pc 选集接口
        if (!webUrl && vodId) {
            try {
                const pl = await webRequest(API_PATHS.PLAY_LIST, {
                    vod_id: /^\d+$/.test(vodId) ? Number(vodId) : vodId,
                    page: 1,
                    page_size: 100,
                });
                const arr = Array.isArray(pl.urls) ? pl.urls : [];
                const hit = vurlId ? arr.find((u) => String(u.vurl_id) === String(vurlId)) : null;
                const pick = hit || arr[0];
                if (pick && /^https?:\/\//i.test(String(pick.url || ""))) {
                    webUrl = String(pick.url);
                }
            } catch (e) {
                logWarn(`网页线直链回查失败: ${e.message}`);
            }
        }
        if (webUrl && /^https?:\/\//i.test(webUrl)) {
            // 兼容直接回传的 APP 线直链（wmvbo）用 okhttp 头
            const isAppHost = /(^|\.)wmvbo\.com$/i.test(hostOf(webUrl));
            candidates.push({
                name: isAppHost ? "APP线" : "网页线",
                url: webUrl,
                header: isAppHost ? makeAppPlayHeader() : makeWebPlayHeader(),
                source: isAppHost ? "app" : "web",
                priority: isAppHost ? 1 : 0,
            });
        }

        if (candidates.length === 0) {
            throw new Error("两条线路均未取到播放直链");
        }

        // 可选转发线：宿主出口被 CDN 403 时，走用户配置的海外/可用网络代理
        if (STREAM_RELAY) {
            for (const c of [...candidates]) {
                if (c.isPreview) continue;
                const relayUrl = buildRelayUrl(c.url);
                if (relayUrl) {
                    candidates.push({
                        name: `${c.name}-转发`,
                        url: relayUrl,
                        header: { "User-Agent": PLAY_UA },
                        source: c.source,
                        isRelay: true,
                        priority: 0,
                    });
                }
            }
        }

        // 并行探测 → 命中的线路排前面；均未命中时优先网页线（海外 CDN77）
        if (PROXY_AGENTS) logInfo("直链探测已启用代理", { proxy: PROXY_URL.replace(/\/\/[^@]*@/, "//***@") });
        const probed = await Promise.all(candidates.map((c) => probeCandidate(c)));
        probed.forEach((p) => {
            logInfo("播放直链探测", {
                line: p.name,
                host: hostOf(p.url),
                status: p.status,
                ct: p.ct || "",
                ok: p.ok,
                ms: p.ms,
                error: p.error || undefined,
            });
        });
        const rank = (p) =>
            p.ok ? (p.isPreview ? 2 : 0) : p.isPreview ? 3 : (p.priority != null ? p.priority : 1) + 1;
        const sorted = [...probed].sort((a, b) => rank(a) - rank(b));
        const hit = sorted.find((p) => p.ok && !p.isPreview) || sorted.find((p) => p.ok);
        if (hit && hit.isRelay) {
            logInfo("转发线命中，已优先返回", { line: hit.name });
        }
        if (!hit) {
            logWarn("两条线路探测均未命中（可能受 CDN 地域/风控限制），仍按默认顺序返回给播放器尝试");
        }

        const urls = sorted.map((p) => ({ name: p.name, url: p.url, header: p.header }));
        const header = urls[0].header;
        const playResponse = { urls, flag, header, parse: hit ? 0 : 1 };
        if (!hit) playResponse.url = urls[0].url;
        logInfo("获取播放地址", {
            lines: urls.length,
            first: urls[0].name,
            host: hostOf(urls[0].url),
            vodId: vodId || undefined,
            vurlId: vurlId || undefined,
        });

        // 弹幕匹配（读取刮削元数据，失败不影响播放）
        let scrapedDanmuFileName = "";
        try {
            const videoIdFromParam = params.vodId ? String(params.vodId) : "";
            const videoIdFromMeta = playMeta?.sid ? String(playMeta.sid).split("#")[0] : "";
            const videoId = videoIdFromParam || videoIdFromMeta || vodId;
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
