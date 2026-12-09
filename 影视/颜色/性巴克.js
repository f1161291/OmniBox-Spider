// @name 性巴克
// @author omnibox-spider
// @description 性巴克(xingbke.cc) 采集源：nginx SSR「seo-*」模板站；8 分组 138 子分类；【1.0.2 修复播放一直转圈】站点已删除的老片（/laosiji/ 路径，分片 403）自动隐藏并在详情页提示，首页改用 /archive-page/?sort=hot 只出可播新片；【风控】464 无 UA / 465 UA 黑名单 / 466 瞬时拦截，内置 4 域名池轮换 + 退避重试
// @version 1.0.2
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/性巴克.js
// @dependencies axios,cheerio

/**
 * ============ 性巴克（tv.xingbke.cc）OmniBox 采集源 ============
 *
 * 【站点事实（2026-12-09 实测，改代码前先读这段）】
 *  1) 程序：自研 nginx SSR，模板类名统一 seo-*（seo-media-card / seo-card-cover /
 *     seo-player-frame / seo-pagination）。不是 MacCMS，没有 /vodshow、/index.php。
 *  2) ★ 风控分级（最容易踩的坑，2026-12-09 实测）：
 *       464  请求没带 User-Agent
 *       465  UA 在黑名单（curl / python-requests / Go-http-client / okhttp 均命中）
 *       466  第三级风控，宿主侧偶发；实测连打 3 次 466 后第 4 次就 200，属可重试的瞬时判定
 *     200  带浏览器 UA 的正常请求
 *     → 脚本必须带浏览器 UA，且对 466 做「换域名 + 退避重试」，不能一次失败就放弃。
 *  3) 域名池（四个域名完全同构，实测首页均 45 卡片、cate4 均 200）：
 *       https://tv.xingbke.cc    156.247.54.x
 *       https://xingbke.cc       156.247.54.x（裸域）
 *       https://m.xingbke.cc     156.247.54.x
 *       https://www.xingbke.cc   23.248.229.x  ← 不同 IP 段，换域即换 IP
 *  4) 路由：
 *       首页        /
 *       分类        /category/cate{n}/         分页 /category/cate{n}/{page}/
 *       分类排序    /category/cate{n}/?sort=hot （?sort=new|like|score 实测与默认一致）
 *       标签        /tag/{关键词}/              分页 /tag/{关键词}/{page}/
 *       往期        /archive-page/              分页 /archive-page/{page}/
 *       往期排序    /archive-page/?sort=hot
 *       搜索        /search/{关键词}/           分页 /search/{关键词}/{page}/
 *       详情        /video/{数字id}/
 *     ⚠️ 搜索页 /search-page/ 只是「搜索面板」，?s= / ?q= / ?keyword= 全部无效（返回 0 条），
 *        真正能出结果的是路径式 /search/{kw}/。
 *  5) 列表卡片：
 *       <article class="seo-media-card">
 *         <a class="seo-card-cover" href="/video/{id}/" title="标题">
 *           <img data-cover="https://{cdn}/..." data-id="{id}" src="/assets/statics/images/loading.jpg">
 *           <span class="seo-duration">57:25</span>
 *         <h3><a href="/video/{id}/">标题</a></h3>
 *         <p><span>标签</span><i></i><span>57.8K 次播放</span></p>
 *       ⚠️ img[src] 是 loading.jpg 占位图，真实封面在 **data-cover**，不能取 src。
 *  6) 【播放·核心】详情页没有裸 m3u8 文本，地址挂在元素属性上：
 *       <div id="article-videos" data-url="/laosiji/2025-12-02/.../xxx.m3u8"
 *            data-cdnline="https://6hfet45t.hkyy0833.com"></div>
 *     前端 JS 用 App.replaceCdn(url) 把 data-url 的 host 换成 cdnLine 再喂 DPlayer。
 *     所以真实播放地址 = data-cdnline + data-url。
 *     同页还有 const cdn_lines = [{cdnLine:"https://6hfet45t.hkyy0833.com",...},
 *                                 {cdnLine:"https://rgdgdv.hkyy0833.com",...}]
 *     —— 两条 CDN 线路，脚本按线路各出一条，主线路挂了可切第二条。
 *  7) ★★ 播放能不能成功，只看 m3u8 路径前缀（v1.0.2 实测确认）：
 *       /video/{日期}/...    → 分片 200（约 4MB/片）→ 可播【新片】
 *       /laosiji/{日期}/...  → 分片 403 AccessDenied → 站点已删除，永久不可播【老片】
 *     老片 403 无法绕过：换 Referer / Origin / Cookie / CDN host（6hfet45t / rgdgdv）/
 *     去掉 hc104 前缀 / 加 query / HEAD 方法 / http 协议，全部 403（响应体是
 *     CloudFront 的 `<Error><Code>AccessDenied</Code>`，即对象已被删除）。
 *     抽样：老片 15/15 首分片 403；新片 12/12 首分片 200。
 *     → 脚本不预检分片（那会拖慢每个详情请求），而是**按路径前缀静态判定**，
 *       把 /laosiji/ 的线路直接隐藏，并在详情正文/播放返回里明确告知用户。
 *
 *  7b) 列表入口的片源构成（决定用户点进去会不会一直转圈）：
 *       /                          100% /laosiji/  全不可播
 *       /archive-page/             100% /laosiji/  全不可播
 *       /archive-page/?sort=hot    100% /video/    全可播  ← 首页与往期默认都用它
 *       cate33 / cate107 / cate121 / cate140        100% /video/  全可播
 *       cate4 / cate20 / cate55                     100% /laosiji/ 全不可播
 *       cate44（约60%可播）、cate92（约5%可播）        混合
 *     老片多来自 2025-12-01~02 的批量导入（首页「最新更新」恰好全是这批），
 *     站点之后再没清理，所以按日期/播放量都分不出来，只能看路径前缀。
 *  8) 封面：CDN 直链（data-cover），无加密、无时效签名，裸 GET 即 200（image/png）。
 *     同目录常带 -small 后缀的小图，脚本优先用 data-cover 原图。
 *
 * 【环境变量】
 *   XB_HOST        站点地址，默认 https://tv.xingbke.cc
 *   XB_UA          自定义 User-Agent（默认 Chrome 134）
 *   XB_TIMEOUT     单请求超时毫秒，默认 15000
 *   XB_COVER       设为 0 关闭封面内联（默认内联成 data:image）
 *   XB_COVER_CONC  封面内联并发，默认 6
 */

const axios = require('axios');
const cheerio = require('cheerio');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[xb]';
/**
 * 域名池。四个域名实测完全同构（首页 45 卡片、cate4 分类页一致），
 * 但解析到两个不同 IP 段：tv/裸域/m → 156.247.54.x，www → 23.248.229.x。
 * 站点风控按请求特征分级返回 464（无 UA）/465（UA 在黑名单）/466（第三级，可重试恢复），
 * 换域名即换 IP 段，是绕过瞬时风控最直接的手段。
 */
const HOST_POOL = Array.from(new Set([
  String(process.env.XB_HOST || '').replace(/\/+$/, ''),
  'https://tv.xingbke.cc',
  'https://xingbke.cc',
  'https://www.xingbke.cc',
  'https://m.xingbke.cc',
].filter(Boolean)));
let HOST = HOST_POOL[0];
const hostHealth = new Map();
const UA = String(process.env.XB_UA || '').trim()
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const TIMEOUT = Math.max(5000, Number(process.env.XB_TIMEOUT || 15000) || 15000);
const COVER_INLINE = String(process.env.XB_COVER || '') !== '0';
const COVER_CONC = Math.max(1, Math.min(12, Number(process.env.XB_COVER_CONC || 6) || 6));

// 官网顶部二级菜单：8 分组 138 子分类（slug 与官网完全一致）
const CATEGORY_GROUPS = [
  { id: 'g1', name: '免费', subs: [['真实破处 - 女人的一血', 'cate4'], ['白虎嫩穴 - 粉粉嫩嫩', 'cate5'], ['各种制服~无限诱惑', 'cate6'], ['性爱教学-不一样的知识', 'cate7'], ['二次元 - CosPlay', 'cate8'], ['户外车震 - 震不止身体还有刺激', 'cate9'], ['淫乱群P - 没洞找洞 有洞就近', 'cate10'], ['淫妻绿奴 - 还是别人的老婆最香', 'cate11'], ['勾引搭讪 - 今天所有女人都是我的猎物', 'cate12'], ['AI明星/网红 - 明星网红的另外一面', 'cate13'], ['户外野战 - 最刺激的还是户外野战', 'cate14'], ['黄播回放', 'cate15'], ['感受颅内高潮 - ASMR', 'cate16'], ['国产三级片', 'cate17'], ['韩国三级片', 'cate18']] },
  { id: 'g2', name: '乱伦', subs: [['亲情用不断', 'cate20'], ['姐弟大战', 'cate21'], ['全家大乱斗', 'cate22'], ['母爱如山', 'cate23'], ['好玩不过嫂子', 'cate24'], ['粉嫩鲍妹妹', 'cate25'], ['小姨子的爱', 'cate26'], ['淫荡儿媳', 'cate27'], ['母女共侍', 'cate28'], ['师生伦鲍连屌', 'cate29'], ['兽父集结地', 'cate30'], ['爷孙畸形的爱', 'cate31']] },
  { id: 'g3', name: '热播', subs: [['每日更新~撸到腿软', 'cate33'], ['高颜尤物 - 看片先看脸', 'cate34'], ['smeeth精选-元气美少女', 'cate35'], ['可爱萝莉 - 粉粉嫩嫩', 'cate36'], ['TS-女人心男人身', 'cate37'], ['女同性恋', 'cate38'], ['口爆颜射 - 征服女人最大的满足感', 'cate39'], ['人间凶器 - 巨乳女神', 'cate40'], ['媚黑婊子 - 母狗爱黑屌', 'cate41'], ['JK妹妹 - 宅男最爱', 'cate42'], ['smeeth精选-福利姬', 'cate43'], ['云集全网 - 网红黑料', 'cate44'], ['你的~女仆妹妹', 'cate45'], ['smeeth-动漫精选', 'cate46'], ['smeeth精选-偷窥街拍', 'cate47'], ['婚纱 - 都说是女人一辈子最美的时刻', 'cate48'], ['反差婊 - 来看反差的骚娘们', 'cate49'], ['骚母狗们~偷情约炮', 'cate50'], ['短剧微剧 - 华流才是最屌的！', 'cate51'], ['直播裸舞秀', 'cate52'], ['色情综艺', 'cate53']] },
  { id: 'g4', name: '网黄', subs: [['辛尤里', 'cate55'], ['阿朱姐姐', 'cate56'], ['NicoLove妮可', 'cate57'], ['御梦子', 'cate58'], ['小桃酱', 'cate59'], ['刘玥', 'cate60'], ['吴梦梦', 'cate61'], ['米菲兔', 'cate62'], ['桥本香菜', 'cate63'], ['小水水', 'cate64'], ['台北娜娜', 'cate65'], ['鸡教练', 'cate66'], ['饼干姐姐', 'cate67'], ['HongKongDoll', 'cate68'], ['樱空桃桃', 'cate69'], ['唐伯虎', 'cate70'], ['小敏儿', 'cate71'], ['下面有根棒棒糖', 'cate72'], ['冉冉学姐', 'cate73'], ['捅主任', 'cate74'], ['粉色情人', 'cate75'], ['小鸟酱', 'cate76'], ['狐不妖', 'cate77'], ['锅锅酱', 'cate78'], ['麻酥酥', 'cate79'], ['私人玩物', 'cate80'], ['八月未央', 'cate81'], ['萌白酱', 'cate82'], ['米娜学姐', 'cate83'], ['okirakuhuhu', 'cate84'], ['香草少女', 'cate85'], ['桃桃酱', 'cate86'], ['Cola酱', 'cate87'], ['柚子猫', 'cate88'], ['西门吹穴', 'cate89']] },
  { id: 'g5', name: '传媒', subs: [['麻豆传媒', 'cate92'], ['糖心VLOG', 'cate93'], ['JVID', 'cate94'], ['91制片厂', 'cate95'], ['星空传媒', 'cate96'], ['其它传媒', 'cate97'], ['性视界', 'cate98'], ['大象传媒', 'cate99'], ['爱豆传媒', 'cate100'], ['杏吧传媒', 'cate101'], ['果冻传媒', 'cate102'], ['精东影业', 'cate103'], ['天美传媒', 'cate104'], ['蜜桃传媒', 'cate105']] },
  { id: 'g6', name: '探花', subs: [['高端外围', 'cate107'], ['足浴会所', 'cate108'], ['精选探花', 'cate109'], ['杏吧探花', 'cate110'], ['街边探店', 'cate111'], ['双飞专场', 'cate112'], ['商K探花', 'cate113'], ['换妻探花', 'cate114'], ['韩国-金先生', 'cate115'], ['李寻欢-寻欢作乐看小李', 'cate116'], ['小宝寻花-探花界的传说', 'cate117'], ['文轩-新生代探花', 'cate118'], ['91沉先生-探花界元老', 'cate119']] },
  { id: 'g7', name: '日韩', subs: [['素人 - 初下海素人', 'cate121'], ['SM - 调教羞辱', 'cate122'], ['人间胸器 - 巨巨巨巨乳', 'cate123'], ['2025热门女优-TOP100', 'cate124'], ['中文字幕 - 看剧情需要中字', 'cate125'], ['高清无码 - 各大AV无码流出', 'cate126'], ['韩国精选', 'cate127'], ['水果派 - 懒人看AV', 'cate128'], ['乱伦 - 来自亲情的爱', 'cate129'], ['NTR - 出轨的娇妻', 'cate130'], ['同人 - 当漫画变成现实', 'cate131'], ['搜查官 - 别动！你被逮捕了', 'cate132'], ['女教师 - 青春时期的幻想', 'cate133'], ['FC2 - 素人类无码AV', 'cate134'], ['户外 - 户外寻求刺激', 'cate135'], ['AV新品推荐', 'cate136']] },
  { id: 'g8', name: '欧美', subs: [['欧美精选', 'cate138'], ['SmeetH推荐', 'cate139'], ['欧美剧情', 'cate140'], ['按摩会所系列', 'cate141'], ['抖音满天星系列-啄木鸟', 'cate142'], ['钞能力之让丈夫做绿帽', 'cate143'], ['剧情版小马拉大车', 'cate144'], ['欧美黑白配', 'cate145'], ['街头搭讪', 'cate146'], ['一起来骑大洋马', 'cate147'], ['超市惩罚女小偷', 'cate148']] },];
/**
 * ★ 片源有效性（2026-12-09 实测，决定「能不能播」的唯一判据）
 *
 *   详情页 data-url 有两种路径前缀，直接决定分片在 CloudFront 上是否还存在：
 *     /video/{日期}/...   分片 200/4MB  → 可播（新片）
 *     /laosiji/{日期}/... 分片 403 AccessDenied → 站点已删除，永久不可播（老片）
 *
 *   抽样证据：
 *     /laosiji/ 老片 15/15 首分片 403（换 Referer / Origin / Cookie / CDN host / 路径变体全 403）
 *     /video/   新片 12/12 首分片 200（cate33 抽样）
 *
 *   列表入口的片源构成差异极大（决定用户点进去会不会一直转圈）：
 *     /                        100% /laosiji/  → 全不可播
 *     /archive-page/           100% /laosiji/  → 全不可播
 *     /archive-page/?sort=hot  100% /video/    → 全可播（首页改用它）
 *     /category/cate33,107,121,140  100% /video/ → 全可播
 *     /category/cate4,20,55         100% /laosiji/ → 全不可播
 *     /category/cate44,92          混合，约 60% / 5% 可播
 */
const PLAYABLE_PATH_RE = /^\/video\//i;
const DEAD_PATH_RE = /^\/laosiji\//i;
/** 已实测「列表全为 /video/ 可播新片」的分类，用于置顶推荐 */
const PLAYABLE_CATES = new Set(['cate33', 'cate107', 'cate121', 'cate140']);
/** 设为 1 时不隐藏失效片源（仅调试用） */
const ALLOW_DEAD = String(process.env.XB_ALLOW_DEAD || '') === '1';

/** 判断一条播放地址是否属于站点已删除的老片 */
function isDeadMedia(url) {
  const u = String(url || '');
  if (DEAD_PATH_RE.test(u)) return true;
  return /\/laosiji\//i.test(u);
}

const TOP_CLASSES = [
  { type_id: 'home', type_name: '可播放精选' },
  { type_id: 'archive', type_name: '往期热门' },
  ...CATEGORY_GROUPS.map((g) => ({ type_id: g.id, type_name: g.name })),
];
function buildClassFilters() {
  const filters = {};
  for (const g of CATEGORY_GROUPS) {
    filters[g.id] = [{
      key: 'sub', name: '子分类', init: '',
      value: [{ name: '全部', value: '' }, ...g.subs.map(([name, slug]) => ({ name, value: slug }))],
    }];
  }
  filters.archive = [{ key: 'sort', name: '排序', init: 'hot',
    value: [{ name: '热门（可播放）', value: 'hot' }, { name: '最新（多为已失效）', value: 'new' }] }];
  return filters;
}
function pickFilter(p, key, alias) {
  const src = (p && (p.filters || p.extend || p.ext || p.filter)) || {};
  if (typeof src !== 'object') return '';
  const v = src[key] ?? (alias ? src[alias] : undefined);
  return String(Array.isArray(v) ? (v[0] || '') : (v || '')).trim();
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

/* ---------------- 基础工具 ---------------- */
function log(level, msg) {
  try { process.stderr.write(`${PREFIX} [${level}] ${msg}\n`); } catch (_) {}
  try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {}
}
function text(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'object') return String(v.name || v.title || v.value || '').trim();
  return String(v).trim();
}
function decodeHtml(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
function absUrl(href, base) {
  const s = String(href || '').trim();
  if (!s) return '';
  if (s.startsWith('data:')) return s;
  try { return new URL(s, base || HOST).href; } catch (_) { return ''; }
}

/**
 * 页面请求。★ 必须带浏览器 UA —— 无 UA 站点直接 465 + 空 body。
 * 跟随 3xx（axios maxRedirects），4xx/5xx 也拿回 body 便于打日志。
 */
/**
 * 单次请求。返回 { code, body }，不抛状态码错误，交给上层决定是否换域/重试。
 */
async function requestOnce(url) {
  const res = await axios.get(url, {
    timeout: TIMEOUT,
    responseType: 'text',
    transformResponse: [(d) => d],
    validateStatus: () => true,
    maxRedirects: 5,
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': `${HOST}/`,
    },
  });
  const code = res.status || 0;
  const body = typeof res.data === 'string' ? res.data : String(res.data || '');
  return { code, body };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 风控状态码分类（实测 2026-12-09）：
 *   464 = 请求没带 UA
 *   465 = UA 在黑名单（curl / python-requests / Go-http-client / okhttp）
 *   466 = 第三级风控，宿主侧偶发；连打 3 次 466 后第 4 次就 200，属**可重试瞬时判定**
 * 处理策略：466 / 5xx / 网络异常 → 换域名 + 退避重试；464/465 是 UA 问题，重试无意义。
 */
const RETRYABLE = (code) => code === 466 || code === 429 || (code >= 500 && code <= 599) || code === 0;

async function fetchHtml(pathOrUrl) {
  const path = /^https?:\/\//i.test(pathOrUrl) ? null : `${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
  // 显式绝对地址（如 CDN）不参与域名轮换
  const absolute = path ? null : String(pathOrUrl);
  const order = HOST_POOL.slice();
  const start = order.indexOf(HOST);
  if (start > 0) order.splice(0, start, ...order.slice(start), ...order.slice(0, start));

  let lastErr = null;
  // 每个域名各试一次，不重复打同一个域名（避免无意义的第 5 次）
  const maxTry = absolute ? 1 : order.length;
  for (let attempt = 0; attempt < maxTry; attempt++) {
    const host = absolute ? '' : order[attempt % order.length];
    const url = absolute || `${host}${path}`;
    let res;
    try {
      res = await requestOnce(url);
    } catch (e) {
      lastErr = new Error(`网络异常: ${e.code || e.message}`);
      hostHealth.set(host, (hostHealth.get(host) || 0) + 1);
      if (attempt < maxTry - 1) { await sleep(300 * (attempt + 1)); continue; }
      throw lastErr;
    }
    if (res.code === 200 && res.body) {
      if (host && host !== HOST) {
        log('warn', `域名切换 ${HOST} -> ${host}（原域名风控）`);
        HOST = host;
      }
      hostHealth.delete(host);
      return res.body;
    }
    if (res.code === 465 || res.code === 464) {
      throw new Error(`HTTP ${res.code}（站点按 UA 分流，无浏览器 UA / UA 在黑名单；当前 UA 前缀 ${UA.slice(0, 40)}）`);
    }
    if (res.code === 466) {
      lastErr = new Error(`HTTP 466（站点风控拦截，已尝试 ${attempt + 1} 个域名）`);
      if (host) hostHealth.set(host, (hostHealth.get(host) || 0) + 1);
      if (attempt < maxTry - 1) {
        log('warn', `${url} 返回 466，换域名重试（第 ${attempt + 1} 次）`);
        await sleep(400 * (attempt + 1));
        continue;
      }
      throw lastErr;
    }
    if (RETRYABLE(res.code)) {
      lastErr = new Error(`HTTP ${res.code}`);
      if (attempt < maxTry - 1) { await sleep(400 * (attempt + 1)); continue; }
      throw lastErr;
    }
    throw new Error(`HTTP ${res.code}`);
  }
  throw lastErr || new Error('请求失败');
}

/* ---------------- 封面内联 ---------------- */
const coverCache = new Map();
function sniffImageType(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (buf.slice(0, 4).toString() === 'GIF8') return 'image/gif';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return '';
}
async function fetchCoverBinary(url) {
  const res = await axios.get(url, {
    timeout: 9000,
    responseType: 'arraybuffer',
    validateStatus: () => true,
    maxRedirects: 5,
    headers: { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8', 'Referer': `${HOST}/` },
  });
  if (res.status !== 200 || !res.data) return null;
  return Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data);
}
/** 封面归一化 + 内联成 data URI（CDN 直链不加密，只是校验魔数） */
async function resolveCover(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (u.startsWith('data:')) return u;
  const abs = absUrl(u, HOST);
  if (!abs || !COVER_INLINE) return abs || u;
  if (coverCache.has(abs)) return coverCache.get(abs);
  let out = abs;
  try {
    const buf = await fetchCoverBinary(abs);
    if (buf) {
      const mime = sniffImageType(buf);
      if (mime) out = `data:${mime};base64,${buf.toString('base64')}`;
    }
  } catch (_) {}
  if (coverCache.size > 400) coverCache.clear();
  coverCache.set(abs, out);
  return out;
}
async function fillCovers(list) {
  if (!COVER_INLINE || !Array.isArray(list) || !list.length) return list;
  let idx = 0;
  const workers = Array.from({ length: Math.min(COVER_CONC, list.length) }, async () => {
    while (idx < list.length) {
      const i = idx++;
      if (list[i].vod_pic) list[i].vod_pic = await resolveCover(list[i].vod_pic);
    }
  });
  await Promise.all(workers);
  return list;
}

/* ---------------- 列表解析 ---------------- */
/** 解析 seo-media-card 卡片；跳过广告卡（.seo-ad-card / .info-row__item） */
function parseList(html, base) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false });
  const out = [];
  const seen = new Set();
  $('#seo-main-content .seo-media-card, .seo-media-grid .seo-media-card').each((_, el) => {
    const $el = $(el);
    if ($el.hasClass('seo-ad-card') || $el.hasClass('info-row__item')) return;
    const a = $el.find('a.seo-card-cover').first().length
      ? $el.find('a.seo-card-cover').first()
      : $el.find('a[href*="/video/"]').first();
    const href = text(a.attr('href'));
    const m = href.match(/\/video\/(\d+)\//);
    if (!m) return;
    const id = m[1];
    if (seen.has(id)) return;
    const img = $el.find('img').first();
    const pic = text(img.attr('data-cover') || img.attr('data-src') || img.attr('data-original') || '');
    const title = text(a.attr('title'))
      || text($el.find('.seo-card-body h3').first().text())
      || text($el.find('h3').first().text())
      || text(img.attr('alt'));
    if (!title) return;
    const dur = text($el.find('.seo-duration').first().text());
    const tag = text($el.find('.seo-card-body p span').first().text());
    seen.add(id);
    out.push({
      vod_id: id,
      vod_name: title,
      vod_pic: pic ? absUrl(pic, base) : '',
      vod_remarks: [dur, tag].filter(Boolean).join(' · '),
    });
  });
  return out;
}
/** 分页：读 .seo-pagination 里最大的页码（分类/标签/搜索/往期通用） */
function parsePageCount(html, page) {
  let max = Number(page) || 1;
  const s = String(html || '');
  const nav = s.match(/<nav class="seo-pagination"[\s\S]*?<\/nav>/i);
  const scope = nav ? nav[0] : s;
  const re = /\/(?:page\/)?(\d{1,5})\/?"/g;
  let m;
  while ((m = re.exec(scope)) !== null) {
    const n = Number(m[1]) || 0;
    if (n > max && n < 100000) max = n;
  }
  return Math.max(1, max);
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    // ★ 首页必须用 /archive-page/?sort=hot：站点首页 / 与默认往期页 100% 是
    //   /laosiji/ 已删除老片（分片 403），点了必然一直转圈。
    //   而 ?sort=hot 实测 20/20 全是 /video/ 可播新片。
    const html = await fetchHtml('/archive-page/?sort=hot');
    const list = await fillCovers(parseList(html, HOST).slice(0, 60));
    log('info', `home list=${list.length}（取自 archive?sort=hot，均可播）`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list };
  } catch (e) {
    log('error', `home 失败: ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  let tid = String(p.categoryId || p.type_id || p.tid || '').trim();
  const sub = pickFilter(p, 'sub', '子分类');
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (sub) tid = sub;
  if (!tid) tid = 'home';
  try {
    // 首页 / 往期
    if (tid === 'home' || tid === '/') {
      const html = await fetchHtml('/archive-page/?sort=hot');
      const list = await fillCovers(parseList(html, HOST));
      const pagecount = parsePageCount(html, page);
      log('info', `category home page=${page} list=${list.length} pagecount=${pagecount}（archive?sort=hot 可播源）`);
      return { page, pagecount, total: pagecount * 20, limit: 20, list };
    }
    if (tid === 'archive') {
      const sort = pickFilter(p, 'sort', '排序');
      // ★ 默认就用 hot：默认排序（new）返回的全是 /laosiji/ 已删除老片，点了播不了
      const qs = sort === 'new' ? '' : '?sort=hot';
      const path = page > 1 ? `/archive-page/${page}/${qs}` : `/archive-page/${qs}`;
      const html = await fetchHtml(path);
      const list = await fillCovers(parseList(html, HOST));
      const pagecount = parsePageCount(html, page);
      log('info', `category archive page=${page} sort=${sort || 'hot'} list=${list.length} pagecount=${pagecount}`);
      return { page, pagecount, total: pagecount * 20, limit: 20, list };
    }
    // 分组：落到该组第一个子分类
    if (/^g\d+$/i.test(tid)) {
      const g = CATEGORY_GROUPS.find((x) => x.id === tid);
      if (!g || !g.subs.length) throw new Error(`未知分组 ${tid}`);
      tid = g.subs[0][1];
    }
    const slug = tid.replace(/^\/+|\/+$/g, '');
    const path = page > 1 ? `/category/${slug}/${page}/` : `/category/${slug}/`;
    const html = await fetchHtml(path);
    const list = await fillCovers(parseList(html, HOST));
    const pagecount = parsePageCount(html, page);
    log('info', `category ${slug} page=${page} list=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * 20, limit: 20, list };
  } catch (e) {
    log('error', `category ${tid} page=${page} 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const keyword = String(p.keyword || p.wd || p.q || p.key || '').trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  if (!keyword) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    // ★ 只能走路径式 /search/{kw}/；/search-page/?s= 是空面板，实测 0 条
    const kw = encodeURIComponent(keyword);
    const path = page > 1 ? `/search/${kw}/${page}/` : `/search/${kw}/`;
    const html = await fetchHtml(path);
    const list = await fillCovers(parseList(html, HOST));
    const pagecount = parsePageCount(html, page);
    log('info', `search "${keyword}" page=${page} list=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * 20, limit: 20, list };
  } catch (e) {
    log('error', `search "${keyword}" 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

/** 从详情页取播放地址：data-url + data-cdnline，以及页面内 cdn_lines 全部线路 */
function parsePlaySources(html) {
  const s = String(html || '');
  const sources = [];
  const seen = new Set();
  const push = (name, url) => {
    const u = String(url || '').trim();
    if (!u || seen.has(u)) return;
    seen.add(u);
    sources.push({ name, url: u });
  };

  // 1) 主播放容器
  let rawPath = '';
  let mainCdn = '';
  const dm = s.match(/id="article-videos"[\s\S]{0,600}?data-url="([^"]+)"/i);
  if (dm) rawPath = decodeHtml(dm[1]);
  const cm = s.match(/id="article-videos"[\s\S]{0,600}?data-cdnline="([^"]+)"/i);
  if (cm) mainCdn = decodeHtml(cm[1]);
  if (!rawPath) {
    // 兜底：全文找第一个 m3u8
    const any = s.match(/["'](\/[^"']*?\.m3u8[^"']*)["']/i) || s.match(/["'](https?:\/\/[^"']*?\.m3u8[^"']*)["']/i);
    if (any) rawPath = decodeHtml(any[1]);
  }

  // 2) 页面内 cdn_lines 列表（两条 CDN 线路）
  const cdnLines = [];
  const lm = s.match(/cdn_lines\s*=\s*(\[[\s\S]*?\])\s*;/i);
  if (lm) {
    try {
      const arr = JSON.parse(lm[1]);
      if (Array.isArray(arr)) {
        for (const it of arr) {
          const line = text(it && (it.cdnLine || it.cdnline || it.url));
          if (line && !cdnLines.includes(line)) cdnLines.push(line);
        }
      }
    } catch (_) {}
  }
  if (mainCdn && !cdnLines.includes(mainCdn)) cdnLines.unshift(mainCdn);
  if (!cdnLines.length) cdnLines.push('');

  // 3) 组合：每条 CDN 线路 + data-url
  if (rawPath) {
    if (/^https?:\/\//i.test(rawPath)) {
      // data-url 已是绝对地址：只加原地址，再按 cdn_lines 换 host 生成备份
      push('线路1', rawPath);
      try {
        const u = new URL(rawPath);
        for (let i = 0; i < cdnLines.length; i++) {
          const cdn = cdnLines[i];
          if (!cdn) continue;
          const c = new URL(cdn);
          if (c.host === u.host) continue;
          const alt = new URL(rawPath);
          alt.protocol = c.protocol;
          alt.hostname = c.hostname;
          alt.port = c.port || '';
          push(`线路${i + 2}`, alt.href);
        }
      } catch (_) {}
    } else {
      const p = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
      let i = 0;
      for (const cdn of cdnLines) {
        i++;
        push(cdn ? `线路${i}` : '默认线路', cdn ? `${cdn.replace(/\/+$/, '')}${p}` : absUrl(p, HOST));
      }
    }
  }

  // 4) 极端兜底：全文所有 m3u8/mp4
  if (!sources.length) {
    const re = /https?:\/\/[^"'\s<>\\]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>\\]*)?/gi;
    let m;
    let n = 0;
    while ((m = re.exec(s)) !== null && n < 6) {
      n++;
      push(`备用${n}`, decodeHtml(m[0]));
    }
  }
  return sources;
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const raw = String(p.videoId || p.vod_id || p.id || p.playId || '').trim();
  if (!raw) return { list: [] };
  try {
    const id = (raw.match(/\/video\/(\d+)\//) || [])[1] || raw.replace(/[^\d]/g, '') || raw;
    const html = await fetchHtml(`/video/${id}/`);
    const $ = cheerio.load(html, { decodeEntities: false });

    let title = text($('.seo-detail-heading h1').first().text())
      || text($('h1').first().text())
      || text($('meta[property="og:title"]').attr('content')).replace(/\s*-\s*性巴克\s*$/, '')
      || `视频 ${id}`;
    title = decodeHtml(title);

    let pic = text($('meta[property="og:image"]').attr('content'))
      || text($('.seo-card-cover img').first().attr('data-cover'))
      || text($('#seo-main-content img').first().attr('data-cover'));
    pic = pic ? absUrl(pic, HOST) : '';
    pic = await resolveCover(pic);

    // 时长 / 播放量 / 标签
    const metaText = text($('.seo-detail-meta').first().text());
    const durM = metaText.match(/\d{1,2}:\d{2}(?::\d{2})?/);
    const tags = [];
    $('.seo-detail-tags a, a[href^="/tag/"]').each((_, el) => {
      const t = text($(el).text());
      if (t && !tags.includes(t)) tags.push(t);
    });

    const descMeta = text($('meta[name="description"]').attr('content'))
      || text($('meta[property="og:description"]').attr('content'));
    const contentParts = [decodeHtml(descMeta), tags.length ? `标签：${tags.join('、')}` : '']
      .filter(Boolean);

    const media = parsePlaySources(html);
    // ★ 老片（/laosiji/）的分片在 CloudFront 上已被站点删除，永远 403。
    //   与其让播放器一直转圈，不如在详情页直接把情况说清楚。
    const alive = ALLOW_DEAD ? media : media.filter((m) => !isDeadMedia(m.url));
    const deadCount = media.length - alive.length;
    if (deadCount > 0) {
      log('warn', `detail ${id} 有 ${deadCount}/${media.length} 条线路属站点已删除老片（分片 403），已隐藏`);
    }

    // 每条 CDN 线路单独成一个 vod_play_sources（宿主详情页显示为「线路1 / 线路2」，
    // 而不是把线路当成两集——两条线路其实是同一个正片，做成两集会误导用户）。
    const sources = alive.map((m) => ({
      name: m.name || '默认线路',
      episodes: [{ name: '正片', playId: m.url }],
    }));

    log('info', `detail ${id} title=${title.slice(0, 40)} media=${media.length} 可用=${alive.length} [${alive.map((m) => m.name).join(',')}]`);

    // 失效片源要在详情页正文里明确告知，否则用户只看到播放器一直转圈
    if (!ALLOW_DEAD && !alive.length && deadCount > 0) {
      contentParts.unshift('⚠️ 该片源已被站点删除（分片返回 403），无法播放。\n建议切换到「可播放精选」或「热播 / 探花 / 日韩 / 欧美」分类下的新片。');
    }

    return {
      list: [{
        vod_id: id,
        vod_name: title,
        vod_pic: pic,
        vod_content: contentParts.join('\n'),
        vod_remarks: durM ? durM[0] : '',
        vod_play_from: sources.map((s) => s.name).join('$$$'),
        vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join('#')).join('$$$'),
        vod_play_sources: sources,
      }],
    };
  } catch (e) {
    log('error', `detail ${raw} 失败: ${e.message}`);
    return { list: [] };
  }
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const playId = String(p.playId || p.url || p.id || '').trim();
  if (!playId) {
    log('warn', 'play 缺少 playId');
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
  const header = {
    'User-Agent': UA,
    'Referer': `${HOST}/`,
    'Accept': '*/*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  };
  try {
    // 老片（/laosiji/）分片已被站点删除，直接告知，不要交给播放器干等
    if (isDeadMedia(playId)) {
      log('warn', `play 该地址属站点已删除老片（分片 403），无法播放: ${playId.slice(0, 80)}`);
      return {
        urls: [],
        flag: 'default',
        header,
        parse: 0,
        danmaku: '',
        msg: '该片源已被站点删除（分片 403），无法播放。请换用「可播放精选」或热播/探花/日韩/欧美分类下的新片。',
      };
    }
    // 直接是播放地址
    if (/^https?:\/\//i.test(playId)) {
      const urls = [{ name: '正片', url: playId }];
      log('info', `play 直链 ${playId.slice(0, 120)}`);
      return { urls, flag: 'default', header, parse: 0, danmaku: '' };
    }
    // 只给了视频 id：回详情页取地址
    const id = (playId.match(/\/video\/(\d+)\//) || [])[1] || playId.replace(/[^\d]/g, '');
    if (id) {
      const html = await fetchHtml(`/video/${id}/`);
      const media = parsePlaySources(html);
      const aliveMedia = ALLOW_DEAD ? media : media.filter((m) => !isDeadMedia(m.url));
      if (aliveMedia.length) {
        const urls = aliveMedia.map((m) => ({ name: aliveMedia.length > 1 ? m.name : '正片', url: m.url }));
        log('info', `play id=${id} 解析到 ${urls.length} 条: ${aliveMedia.map((m) => m.name).join(',')}`);
        return { urls, flag: 'default', header, parse: 0, danmaku: '' };
      }
      if (media.length) {
        log('warn', `play id=${id} 仅有 ${media.length} 条线路且均为站点已删除老片（分片 403）`);
        return {
          urls: [], flag: 'default', header, parse: 0, danmaku: '',
          msg: '该片源已被站点删除（分片 403），无法播放。请换用「可播放精选」或热播/探花/日韩/欧美分类下的新片。',
        };
      }
      // 拿不到直链：把详情页交给宿主嗅探
      const pageUrl = absUrl(`/video/${id}/`, HOST);
      log('warn', `play id=${id} 未解析到直链，回退 parse=1 交宿主嗅探`);
      return { urls: [{ name: '页面嗅探', url: pageUrl }], flag: 'default', header, parse: 1, danmaku: '' };
    }
    log('warn', `play 无法识别的 playId: ${playId.slice(0, 60)}`);
    return { urls: [], flag: 'default', header, parse: 1, danmaku: '' };
  } catch (e) {
    log('error', `play ${playId.slice(0, 60)} 失败: ${e.message}`);
    return { urls: [], flag: 'default', header, parse: 1, danmaku: '' };
  }
}
