# OmniBox Spider 实战经验沉淀

## 1. 最小改动原则
- 优先复制副本修改，不动源文件。
- 一次只解决一个明确目标，避免顺手重构。
- patch 前先确认锚点存在，避免错插到 search/catch 等错误位置。

## 2. 静态检查只是最低标准
- JavaScript 修改后必须执行 `node --check`。
- Python 修改后必须执行 `python3 -m py_compile`。
- 语法通过不等于运行正确，关键路径仍要额外核对。

## 3. 关键路径回归检查
改完后至少核对：
- `detail()` 能正常返回 `list: [vodDetail]`
- `vod_play_sources` 在有数据时不为空
- `play()` 能返回 `urls`
- 关键环境变量没有被误删（如 `SOURCE_NAMES_CONFIG`）

## 4. const / let 风险检查
- 可能被重新赋值的变量必须用 `let`，不要误用 `const`。
- 尤其注意：`playSources`、`vodName`、`vodPic` 这类后续可能会改写的变量。

## 5. 排序逻辑规则
- 排序只放在 `detail()` 最终返回前。
- 只改 `playSources` 顺序，不改 `episodes` 结构。
- `DRIVE_ORDER` 只用于详情页线路排序，不用于搜索结果排序。

## 6. 并发策略
- `play()` 可把 `getDriveVideoPlayInfo` 与元数据/弹幕链路并行。
- `detail()` 不要全量 `Promise.all` 打满，默认改为限并发（建议 4）。
- 元数据/弹幕失败不应阻塞播放主链路。

## 7. 交付说明模板
每次交付至少说明：
1. 修改的文件路径
2. 版本号变更（旧 -> 新）
3. 静态检查结果
4. 本次核心改动点

## 8. Web 播放链路优先保 URL 完整性
- 对 OmniBox 网页端（`context.from === "web"`）的播放链路，优先保证 URL 在 `detail -> play -> 前端` 全链路中完整透传。
- 如果播放页 / 直链自带 `&token`、`&time`、`sign` 等查询参数，不要裸传到 `playId`；优先先编码（如 `encodeURIComponent`），到 `play()` 再解码。
- 网页端很多时候不会可靠消费返回的 `header`；因此不要把 `Referer` / `UA` / `Origin` 当成 web 端成功播放的唯一前提。
- 若站点强依赖 header，优先考虑：
  1. 在 `play()` 内提前解出最终可播直链
  2. 或走代理层，而不是假设网页端一定会带你返回的 header

## 9. GitHub PR 正文排版
- 用 `gh pr create` / `gh pr edit` 传正文时，必须使用真实换行，不要把字面 `\n` 当成换行提交。
- 稳妥做法：优先写入临时 `.md` 文件，再用 `--body-file` 传给 GitHub CLI。
- PR 标题、正文、交付说明默认优先中文，除非上游仓库明确偏好英文。
- 如果是修 OmniBox 播放链路问题，PR 描述里要明确写清：问题出现在哪一段链路（如 `playId` 透传 / web header / 嗅探兜底），避免 reviewer 只看到“修播放”这种过于笼统的表述。

## 10. 新站分类 code 不要靠猜
- 新写 OmniBox 站点源时，首页 `class.type_id` 与分类请求里的 `topCode`，优先从站点前端真实菜单 / 路由 / hydration 数据里抠出真实 code，不要凭经验猜 `tv`、`anime` 这类通用名字。
- 真实站点经常使用自己的 code，例如这次乌云影视实际用了 `tv_series` 与 `animation`；如果误写成 `tv` / `anime`，分类接口会直接 500。
- 遇到分类报错时，先排查：`class.type_id` 是否与站点前端真实 code 一致，其次再看 filters 和分页参数。

## 11. filters 返回结构要贴 OmniBox 前端预期
- 当前 OmniBox 前端里，首页 `filters` 更稳妥的返回格式仍是：`分类ID -> 筛选项数组`。
- 每个筛选项对象优先按常见形状返回：`{ key, name, init, value: [{ name, value }] }`。
- 如果误返回成自定义对象嵌套（例如 `movie: { sort: [...] }` 这种 object-of-objects），前端可能在点击分类时直接报错。

## 12. 新增采集源后别忘了补更新注解
- 参考 OmniBox-Spider 现有采集源头注释，新源落仓时除 `@name` / `@version` 外，通常还应补齐：`@author`、`@description`、`@downloadURL`。
- 若该脚本准备走远程更新链路，`@downloadURL` 应直接指向仓库主分支可访问的原始文件地址。
- 这类注释补齐后，记得同步升级 `@version`，并重新做一次静态检查。

## 13. filters 结构必须贴前端实际字段名
- OmniBox 首页 `filters` 默认不要再返回旧习惯的 `{ n, v }` 子项；前端更稳妥的结构是：
  - `[{ key, name, init?, value: [{ name, value }] }]`
- 如果筛选项子项仍返回 `{ n, v }`，前端可能只渲染骨架屏、点击后不生效，表面看像“接口错了”，本质是字段名不匹配。
- 写新源或改旧源时，筛选结构至少检查：
  1. 顶层是 `分类ID -> 筛选项数组`
  2. 每个筛选项有 `key / name / value`
  3. `value` 内每项优先用 `name / value`
  4. 需要默认值时补 `init`

## 14. play 日志要把入参、页面地址、嗅探地址、出参打全
- 只记“播放失败”没用，排查 OmniBox 播放链路时，日志至少应覆盖：
  1. `play()` 原始入参
  2. 解析后的 `playId`
  3. 实际回读的播放页 URL
  4. 参与 `sniffVideo` 的 URL 与 headers
  5. `sniffVideo` 返回值
  6. 最终返回给宿主的出参（成功 / 回退）
- 对这类前端混淆站，如果短期还没解出直链，至少先把日志打全，方便后续继续抠真实播放链路。

## 15. 页面型站点首页解析不要误抓 SEO 区和轮播区
- 像 `dyrsok.com` 这种页面型站点，首页往往同时存在：
  1. `sr-only` / `webseo` 之类给搜索引擎看的链接区
  2. 轮播 `swiper` 推荐区
  3. 真正的列表卡片区
- 如果首页抓取条件写得太宽（例如只按 `a[href*="/dyrscom-"][title]` 抓），就很容易出现：
  - 标题对了，但图片抓成轮播图
  - 描述抓成整块轮播文案
  - 首页卡片信息串台
- 更稳妥的做法：优先锁定真实卡片容器（如带 `data-url/data-cover` 的卡片锚点），不要把 SEO 链接和轮播推荐混进普通列表。

## 16. 详情页线路必须逐线路抓，不能只看当前默认线路
- 页面型站点详情页经常同时展示：
  - 线路 tab（如 `originTabs`）
  - 当前线路对应的选集列表
- 只解析当前页面默认线路，会导致：
  - `vod_play_sources` 实际只有 1 条
  - 但备注或 tab 看起来有很多线路
  - 用户体感就是“线路不对 / 线路缺失”
- 正确做法：先解析所有线路入口，再逐个进入各 `?origin=...` 页面分别提取选集，最后按真实线路构造 `vod_play_sources`。

## 17. 播放链要返回“最终可播地址”，不是中转第一跳
- 对一些页面型站点，详情页里提取到的 `/api/m3u8?...` 可能只是第一跳，不是最终可播地址。
- 例如 `dyrsok.com` 的实际链路是：
  1. 页面内 `/api/m3u8?origin=...&url=...`
  2. 302 到 `box.dyrs.com.de/api/super?id=...`
  3. 主清单里再给出 `/api/m3u8?id=...&raw=1`
  4. `raw=1` 子清单才更接近最终可播 m3u8
- 经验：`play()` 里不要满足于“拿到第一跳就返回”，应继续探测到更稳定、更终态的清单地址。

## 18. URL 放进请求头前必须先编码，尤其是中文参数
- 如果 `playId.page` 里包含中文查询参数（如 `?origin=超级线路`），直接把原始 URL 放进请求头 `Referer`，Node/宿主可能报：
  - `Invalid character in header content ["Referer"]`
- 经验：任何会写进 header 的 URL，先做 `encodeURI(...)` 再使用；否则排查时会误以为是站点接口失效，实际是 header 非 ASCII 崩了。

## 19. SDK 播放记录要异步写，并把图片一起带上
- 使用 `OmniBox.addPlayHistory()` 时，默认不要阻塞主播放链；更稳妥的做法是：
  - 主链先返回播放地址
  - 后台异步 `getVideoMediaInfo()` + `addPlayHistory()`
- 如果希望“播放记录”卡片显示正确封面，不能只写 `title/playUrl`，还要把：
  - `pic`
  - 更准确的 `title`
  - `episodeName`
  一起传入。
- 否则用户侧会看到：记录写进去了，但封面是灰底空图，标题也不够准确。

## 20. 仓库 openclaw 分支是正式真源，工作区副本只是调试镜像
- 当一个脚本同时存在：
  - 仓库正式文件（如 `OmniBox-Spider/影视/采集/xxx.js`）
  - 工作区调试副本（如 `workspace/xxx.omnibox.js`）
- 一旦已经决定“后续以 openclaw 分支继续开发”，就必须明确：
  - `openclaw` 仓库文件 = 最新正式真源
  - 工作区副本 = 临时镜像 / 调试稿
- 否则很容易出现：
  - 先在工作区改了一轮
  - 又在仓库里改了一轮
  - 两边逻辑逐渐分叉
  - 最后连自己都分不清哪份才该提交 PR
- 经验：如果要保留工作区镜像，也应始终从仓库正式文件反向同步出去，而不是反过来用调试稿覆盖正式文件。

## 21. 磁力详情响应优先贴近传统 `vod_play_url` 思路，不要过度包装
- 这次木卡库 / 不太灵磁力调试里，一个关键教训是：用户给的参考爬虫（`粉妹自用磁力版.磁力 种子 电驴.php`、`四合一磁力.php`、`磁力.py`）真正值得对齐的是**详情接口磁力响应格式**，不是先入为主地改播放逻辑。
- 对磁力 / 电驴 / 种子类详情分集，优先保持：
  1. `episodes[].name` 用短标题（如 `第05集` / `第01-04集`）
  2. `episodes[].playId` 尽量直接放 magnet / ed2k / torrent 链接本身，或极轻量 payload
  3. 不要一上来就在 `playId` 里塞大段 JSON 元数据
- 原因：某些 OmniBox / TVBox 前端对详情选集按钮渲染很脆弱；`playId` 过重、字段过花时，可能出现：
  - 按钮空白
  - 详情能显示但点不动
  - 播放阶段取值异常
- 如果用户明确给了“可用参考爬虫”，先对齐参考爬虫的**详情分集表达方式**，再决定要不要在 `play()` 里额外增强。

## 22. 新建脚本落仓时，`@downloadURL` 和最终仓库路径必须一起收尾确认
- 新建 OmniBox-Spider 脚本时，不能只顾着功能通了就发 PR；落仓前至少再检查一轮：
  1. 最终目录是否正确（如 `影视/磁力`）
  2. 最终文件名是否符合用户要求（例如不带 `.omnibox`）
  3. 头注释是否已补 `@downloadURL`
  4. `@downloadURL` 是否指向 **main 分支最终文件路径**，而不是工作区调试名或旧路径
- 这一步应视为新建源交付清单的一部分，不要等用户提醒后再补。

## 23. 解析源配置优先做成“全局环境变量 + 默认补足 + 按地址去重”
- 如果多个解析型脚本都可能复用同一批解析接口，优先抽成全局环境变量（如 `PARSE_APIS`），不要每个脚本都单独造一套 `MOVIE360_PARSE_APIS`、`XXX_PARSE_APIS`。
- 更稳妥的合并策略是：
  1. 先读环境变量里的解析源
  2. 再补默认内置解析源
  3. 按“解析地址 URL”去重
  4. 若环境变量与默认项重复，优先保留环境变量项（包括其自定义名称）
- 这样既能保留默认可用性，又能让用户在全局层覆盖优先级与线路名称。

## 24. 解析接口返回 HTML 时，不要直接判失败；先嗅探，再回退原生地址交给播放器兜底
- 解析型接口不一定都返回 JSON；很多 `...?url=` / `...?jx=` 接口实际返回的是 HTML 播放页。
- 更稳的处理顺序应是：
  1. 若返回 JSON，且状态成功且有 `url`，按 JSON 结果处理
  2. 若不是 JSON，则对“解析页地址本身”调用 `sniffVideo`
  3. 若嗅探无结果，或 JSON 缺 `url` / 状态失败，则回退原生目标地址，并设置为交给播放器继续解析的模式（如 `parse=1`）
- 这样能避免日志里大量出现 `Unexpected token '<'` 后直接把整条线路判死，同时保留前端/播放器自己的兜底能力。

## 25. 吃瓜/图文站的详情必须返回 `{ list: [...] }`，扁平对象宿主不认
- 症状：本地数据解析全通（列表/详情字段都对），但宿主里"没有详情页、不能播放"。
- 根因：图文/吃瓜站（如 51吃瓜/黑料网/17吃瓜）的 `detail()` 返回的是 `{ list: [ { vod_id, vod_name, vod_play_sources } ] }`，
  而如果按普通影视采集源返回扁平 `{ vod_id, vod_play_sources }`，宿主解析不出详情项，点播链路也走不到。
- 交付这类源时，detail 一律按 list 包裹返回；play 返回 `urls/flag/header/parse` 四件套，header 带 User-Agent/Referer/Origin。

## 26. 带 auth 签名的封面图在 OK影视 显示标题首字：走稳定图床 + AES 解密内联，而不是直抓原 URL
- 症状：OK影视 封面显示"标题第一个字"占位图，UZN 显示正常。
- 判别：OK影视 对带 `?auth=`/查询串的图片 URL 处理有缺陷（URL 解析失败→用标题首字生成占位图）。
- 两级坑：
  1. 直接把原图 URL 交给宿主 → OK影视 不认查询串。
  2. 脚本抓原图转 data URI → 若脚本运行 IP 被图床 CDN（Cloudflare）挡（HTTP 200 但 content-length:0），抓图失败回退原 URL，等于没修。
- 正解（同源图床三类 URL 的选用）：以 91探花/51吃瓜/黑料网 的 `*.qnlycc.cn` / `expose.eisees.com` 体系为例：
  - `expose.eisees.com/...?auth=短期签名`：给前端用的，OK影视 不认、脚本 IP 可能取不到空图。
  - **`new2.qnlycc.cn/<同路径>.webp`：无签名稳定图源，但 AES-128-CBC 加密**（key/iv 与 51吃瓜/黑料网同源：`f5d965df75336270` / `97b60394abc2fbe1`，可用环境变量覆盖）。
  - `pic.qnlycc.cn/...`：gif 图，同样 AES 加密。
  - 路径映射：`expose.eisees.com/upload_01/x.jpeg?auth=...` → `new2.qnlycc.cn/upload_01/x.jpeg.webp`；详情图 `expose.../upload/xiao/x.png?auth=...` → `new2.qnlycc.cn/upload/xiao/x.png.webp`（取 expose 域名之后的完整 path + `.webp`，不要限制只匹配 `/upload_01/`）。
- 标准处理链路（封装 `resolveCover`，限并发 4 + Map 缓存）：
  1. `exposeToNew2(url)`：expose URL 转 new2 稳定图（去 auth 查询串、加 `.webp`）。
  2. axios 抓 new2 图（responseType arraybuffer，带站点 Referer）。
  3. `decryptCoverBytes`：先 sniff 明文（JPEG/PNG/GIF/WebP）；若非明文则 AES-128-CBC 解密后再次 sniff（解密结果常是 RIFF/WebP）。
  4. 成功则 `data:${mime};base64,${body.toString('base64')}` 内联；失败回退原 URL（不阻塞主链路）。
- 验证要点：必须**用真实图床图片**跑一遍，确认能抓到非空字节、AES 解密出正确 magic（RIFF/JPEG）、转出 `data:image/...`；只测"抓不到图时回退原 URL"是假通过。
- 相关变量：`TANHUA_COVER_INLINE`（默认开）、`TANHUA_COVER_KEY/IV/HOST` 可覆盖。

## 27. 逆向 SPA 数据接口的标准流程（17吃瓜/91探花 实战）
- 站点是"停放页/Loading 页"时，不要急着判定无数据；按链路跟到底：
  1. Loading 页的 `/js/common.js` → 动态加载 `/js/index.js`（带随机参数）。
  2. `index.js` 常是 packed/eval 混淆：用 `vm.runInNewContext(code,{ eval:s=>unpacked=s })` 拦截 eval 直接拿解包后源码。
  3. 源码里会暴露真实域名数组、fallback、图片探测逻辑（如 `yes.png` onload 才跳转）。
  4. 真正的 SPA（Vite）再抓 `/assets/index-*.js`，从中找 API base（如 `/wp-json/wp/v2`）、API 域名数组、签名函数。
- 自定义签名常见形态：`session_id = base64(XOR("秒|HTTP方法|路径", 循环密钥))`（秘钥常量直接在 JS 里，如 `TESTLBSA`）。用 Node Buffer 逐字节 XOR+base64 即可复现，无需 crypto-js。
- 找具体端点：主 JS 只需确认 export 映射（如 `aP=GET封装, aQ=base路径, aR=POST封装`），各业务端点在异步 chunk（如 `pages-*.js`）里，用 `grep concat(base,"/xxx")` 提取。
- WordPress REST 变形站点端点不一定是标准 `posts`，常见自定义：`metaList`(分类)、`postList`(列表/搜索)、`postSingle?id=`(详情)、`optionsSetting`(无鉴权探活，先测它确认域名可用)。

## 28. GitHub 推送隧道：gh-proxy.com 偶发 commit_refs_rules 拒绝，改用 js.* 加速地址
- 本会话仓库 `f1161291/OmniBox-Spider` 的直接 GitHub 地址不稳定（GnuTLS/HTTP2/443 连接问题），推送需走加速隧道。
- 旧隧道 `https://gh-proxy.com/https://github.com/...` 可用，但偶发返回 `fatal error in commit_refs_rules` 拒绝推送；重试有时能成功，不稳定。
- 用户提供的加速地址（2026-11-26 实测 4 个全部可用，读 `ls-remote` 与写 `push` 都正常）：
  - `https://js.xiray.cc.cd`   ← 首选，实测第一个即推送成功
  - `https://js.crash.cc.cd`
  - `https://js.fizz.de5.net`
  - `https://js.xiray.de5.net`
- 推送格式（与 gh-proxy 一致，域名 + 原始 GitHub URL）：
  ```
  git remote set-url origin "https://js.xiray.cc.cd/https://github.com/f1161291/OmniBox-Spider.git"
  git push origin main
  git remote set-url origin "https://github.com/f1161291/OmniBox-Spider.git"   # 还原
  ```
- 流程：默认用 `js.xiray.cc.cd`；失败再依次试其余 3 个；gh-proxy 降为最后兜底。
- **2026-12-01 实测补充：隧道域名会整体挂掉（DNS 解析不到），要会降级。** 那一轮 `js.xiray.cc.cd` / `js.crash.cc.cd` / `gh-proxy.com` / `github.com` 全部 `Could not resolve host`（连直连 GitHub 也解析不到），只剩 `js.fizz.de5.net` 和 `js.xiray.de5.net` 有解析。其中：
  - `js.xiray.de5.net` 推送返回 `error: RPC failed; HTTP 405`（只读可用、写入被拒）；
  - `js.fizz.de5.net` 推送成功（`8db962a..322916c`）。
  - 排查方式：`getent hosts <域名>` 逐个看解析，别只试 push；解析不到的域名直接跳过，别在同一个域名上反复重试浪费轮次。
  - 判定是否真推送成功：`git push` 输出里出现 `旧sha..新sha  HEAD -> main` 才算；405 / `Everything up-to-date` 都不算。

- 注意：推送前确认 `git status` 干净，避免把测试提交留在远端；若做了测试提交需 `git reset --hard HEAD~1` + `git push --force` 撤销。

## 29. 纯前端 SPA 站：接口域名与展示域名完全分离，且「菜单里一半是广告位」（91西瓜 91xg.tv 实战）

91xg.tv 这类站是**同一套 CMS 模板批量开站**的产物（本站落到 www.xigua662.com），特征非常稳定：

- 首页 HTML 只有骨架（`<div id="homeWrap"></div>` + `getHomeV()`），数据全靠 `xhr.open("POST", ...)`。
- **数据接口在完全不同的域名上**：展示站是 `www.xigua662.com`，真实网关是 `https://xmjk.kphm88.com/forward`。不要试图从展示站抓 HTML，直接看 JS 里的 `xhr.open`。
- 用 `grep -o 'command:"[A-Z_]*"'` 一次性列出全部 command，比逐个读函数快得多。本站只有 3 个：`WEB_GET_ALL` / `WEB_GET_INFO` / `WEB_GET_INFO_DETAIL`。
- **一定要抓 `getDataInit`**：它返回 `menu0ListMap`（真实分类树）和 `macVodLinkMap`（播放线路服务器表）。详情接口给的 `vod_url` 只是相对路径 `/video/m3u8/xxx/playlist.m3u8`，必须拼 `macVodLinkMap[vod_server_id].LINK_N` 才是完整地址；封面同理拼 `PIC_LINK_1 + vod_pic`。漏掉这一步会得到一堆 404。
- **分类菜单要过滤**：`menu0ListMap` 里前 5 组是真实内容（传媒/视频/电影/图片/小说），其余 20 组 href 全指向 `123adpda.com/*.html` 博彩广告位。判据：`href` 以 `http` 开头 或 `type_jumpurl` 非空 → 剔除。
- **`typeMid` 决定详情结构**：`typeMid=1` 是视频（`vod_url` 是 m3u8 路径），`typeMid=2` 是图文（`art_url` 是 HTML 片段，含 `<img>` 是图片集、不含是小说正文）。**但本仓成人向采集源默认只做视频**——用户明确要求不收图片/小说分类，所以 `mapItem` 里遇到 `art_name != null || href === "imageShow.html"` 直接 `return null` 过滤掉，`typeMid` 固定 1。若确实要收图文，务必先判 `<img>`，否则会把 `<img onclick="if(this.width>=1024) window.open(...)">` 的 JS 片段当成播放地址（本站实测踩过）。
- 列表里 `art_pic` 可能是 `[db:图片]` 这种数据库占位串，不是 URL，必须显式判空，否则宿主渲染破图。
- 搜索复用 `WEB_GET_INFO`：`typeId=0, typeMid=1, content=关键词, type=1`，不需要单独接口。
- 分页用 `data.pageAllNumber` 作 `pagecount`（实测 typeId=6 有 148 页），比「本页满即 page+1」准。

## 30. AES-128 HLS 落地前先验三件套的 CORS，别急着写代理

判断「要不要自建分段代理」只需一次 `curl -I -H 'Origin: ...'`：

- `playlist.m3u8` → `access-control-allow-origin: *`
- `encrypt.key` → `Access-Control-Allow-Origin: *`（这个最容易挂，很多站 key 不给 CORS）
- `encrypt0000.ts` → `access-control-allow-origin: *`

三者都带 `*` 就直接 `parse: 0` 返回 m3u8，浏览器端原生 HLS 自行取 key 解密，零代理零 CPU。91西瓜三者全开（key 16 字节、ts `video/mp2t`），PPnix 那种 key 无 CORS 的才需要同源代理。

## 31. 播放响应 "json: cannot unmarshal string into Go value of type map[string]interface {}" 与自动下一集偶发失败
- 宿主 Go 端解析 play 响应时要求顶层是 JSON 对象（map[string]interface{}）。报这个错说明 stdout 上多出了一行字符串（异常字符串 / 日志字符串），被当成播放响应。
- 排查顺序：①脚本里所有 console.log/process.stdout.write/OmniBox.log —— 必须全走 stderr（红果短剧已用 `function log(){process.stderr.write(...)}`）；②play() 是否有 try 外的取值/throw（如 `const flag = bodyOf(params)?.flag` 在 try 外），异常会逃逸到 runner 变成 stdout 字符串；③runner 是否把 reject 结果序列化成字符串。
- 稳妥修复：导出层用 `playSafe()` 包一层——`try { const r = await play(...); if (r && typeof r==='object' && !Array.isArray(r) && Array.isArray(r.urls)) return r; throw ... } catch { return {urls:[],flag,header:{},parse:0} }`，`module.exports` 导出 `play: playSafe`。同时把 play 入口所有取值移进 try。这样任何逃逸异常都不会变成 stdout 字符串。
- 验证：vm 加载脚本，hook process.stdout.write/console.log 收集所有顶层输出，连续调用 play 30 次（含有毒 getter、undefined、null、字符串参数），断言每次返回对象、urls 是数组、stdout 输出为 0。
- 注意：空 `urls: []` 是合法 JSON 对象，不会触发这个错；不要往 urls 里塞空 URL 占位，那会让播放器异常。

## 32. 采集站换域且前台模板全换（旧解析器全废）时，别打补丁，直接按新模板重写五方法
修罗影视旧域 xlys02.com SSL 失效，新域 www.xlysw.ggff.net 从 Bootstrap（`.row-cards .card-link` + `/{id}.htm` + AES `/lines` 接口）换成 MacCMS **myui** 模板。这种「域名+模板一起换」的场景，旧解析器（选择器/URL 形态/播放协议）没有任何一处能复用，逐个打补丁只会留一堆死代码，正确做法是摸清新站五种页面结构后整体重写。
- 新 myui 模板识别特征：卡片 `.myui-vodlist__box`（封面在 `<a style="background:url(...)">` 而非 img）；详情 `#playlist1 .myui-content__list li a`；分页 `.myui-page` 文本「1/835」；详情路径 `/detail/?{id}.html`、播放 `/video/?{id}-{from}-{part}.html`、分类 `/list/?{typeId}-{page}.html`（第 1 页无 -N 后缀，第 N 页 `-N`）。
- 播放明文化：新站播放页内 `<script>var now="https://.../index.m3u8";...>`，master 里 `#EXT-X-STREAM-INF` 后跟相对子流 `2000k/hls/index.m3u8`，需 resolve 成绝对 URL 再 `parse:0`（子流 VOD 无 AES）。旧站的 AES pid+/lines 整套 CryptoJS 逻辑可删干净（连带 @dependencies 里的 crypto-js）。
- 封面坑：myui 列表封面在 style `background:url()`，详情封面在 `img[data-original]`（src 是 load.png 占位），别只取 img src。
- 分页验证：置顶推荐会让前若干条 ID 在多页重复，判断分页是否生效要看**整页内容 hash 或后段 ID**，不能只看第一条——实测 `/list/?1-2.html` 与 `/list/?1.html` 前 5 条相同但 hash/后段不同，分页其实是好的。
- 搜索模板同样换血：新站 `search.php` + POST `scheckAC=check` + 验证码图 `/include/vdimgck.php`（需带 PHPSESSID），旧 `/search/{kw}?code=X` GET 全废；本机无 OCR 时保留环境变量 OCR + ymck 聚合兜底即可，筛选路由 `search.php?searchtype=5&tid=1` 也需验证码，category 不必接筛选。
- filters 的 key 要跟着分类 ID 改（新站 `1`/`2` 而非旧 `movie`/`tv`），否则前端筛选按钮对不上类型。

## 33. 站点域名没变但 SNI 被 RST：axios 自定义 httpsAgent 覆盖 SNI，且必须处理反代 URL 与封面域

现象：域名 DNS 正常、TCP 443 通，但所有 HTTPS 请求 `curl exit 35 / Recv failure: Connection reset by peer`，HTTP000。宿主 `OmniBox.request` 无法设置 SNI/证书校验，换域名/加 Host 头都无效。

判定是否 SNI 封锁（决定性实验，openssl 直连源站 IP）：
- `openssl s_client -connect <IP>:443 -servername 真域名` → `SSL handshake has read 0 bytes`（被 RST）。
- 同 IP 换 `-servername example.com` 或 `-noservername` → 握手成功，看证书 `subject/CN`（常见 CloudFlare Origin CA）。
- 结论：针对该 SNI 的封锁，不是站点下线。乌云影视 wooyun.tv→52.221.32.86 就是这种（证书 SAN 是 `api.oztui.com`，非 wooyun.tv）。

修复三件事（缺一不可，光换请求层照样播不了/没封面）：
1. **请求层换 axios + 自定义 agent**：`const agent = new https.Agent({ rejectUnauthorized:false, servername:"example.com" }); axios.get(url,{httpsAgent:agent,...})`。保留原域名做 DNS 解析（不写死 IP，避免 IP 变更失效），只用 agent.servername 覆盖 SNI；servername 填任意非封锁域名即可（example.com/api.oztui.com/cloudflare.com 实测都通）；证书不匹配必须 `rejectUnauthorized:false`。仓库先例：短剧/河马短剧.js、网盘/木偶.js。@dependencies 补 axios。
2. **play 返回 URL 去反代前缀**：API 返回的 playUrl 常是 `https://wooyun.tv/gen_domestic/<真实CDN>/index.m3u8` 反代路径——宿主播放器无法覆盖 SNI，走 wooyun.tv 必被 RST。用 `url.match(/^https?:\/\/[^/]+\/(gen_[a-z0-9_]+\/)(https?:\/\/.+)$/i)` 剥掉前缀返回真实 CDN 直链（裸请求实测 HTTP200）。否则脚本自己能拿到、用户却播不了。
3. **封面避开被封锁的子域**：API 常给两套封面字段（`posterUrlS3`=static.wooyun.tv 被封 / `posterUrl`=真实图床 ynztctv.com、img.dytt-tupian.com 可用）。pickPoster 优先级要真实图床在前、显式跳过 `wooyun.tv` 域，否则封面全灭。先统计字段覆盖率（实测 54/54 都有真实 posterUrl）再定。

验证：vm 加载 + 假 SNI agent 打真实网络跑五方法，断言 stdout 污染 0、error 日志 0；另外单独用 curl 裸请求（不带任何 SNI 绕过）测 play 真实 CDN 直链与封面真实图床是否 HTTP200——因为宿主浏览器/播放器没有 agent 兜底，这一步才是用户实际体验。

**宿主落地修正（重要）**：axios 的 `httpsAgent.servername` 在**本地 Node vm 实测能通，但宿主 adapter 不一定生效**——用户反馈「主页加载不出来」即此（乌云影视 v1.1.5）。宿主环境里 axios 可能用自定义 adapter 完全忽略 `agent.servername`，SNI 仍发真域被 RST。稳妥做法：**直接用 Node 原生 `https.request`** 自己掌控 agent，不依赖 axios adapter：`https.request({hostname,port,path,method,agent:new https.Agent({rejectUnauthorized:false,servername:"example.com"}),headers}, cb)`，用 `new URL(url)` 拆 hostname/path，收集响应体，setTimeout destroy。乌云影视 v1.1.6 改成这个后宿主正常。结论：SNI 绕过场景优先原生 https.request，别押宝 axios agent 在宿主生效。

## 34. 网盘资源导航站（aipan.win）适配：列表/搜索走 JSON API，详情走 raw SSR HTML，播放照搬 4K指南 模板

站点是 Next.js App Router 网盘索引站，**本身不播放**，只索引夸克/百度/光鸭/迅雷分享链接。适配要点：

1. **列表和搜索优先找客户端 API，别解析 RSC flight**：搜索页 `/search?q=` 是 CSR（`BAILOUT_TO_CLIENT_SIDE_RENDERING`，raw HTML 无卡片），从搜索页专属 JS chunk 里挖到 `fetch('/api/movies/search?q=')`。列表 API `/api/movies/list?page=N&pageSize=30`，实测 `sort=rating/genre=动画/region=华语/res=quark/imdbMin=8` 筛选参数全部真实生效，`total` 真实（4067/336/1001…）。找法：对比首页与搜索页的 `<script src>`，搜索页独有 chunk 里就有 fetch 端点。
2. **详情用 raw SSR HTML + cheerio，不用 flight**：`/movie/{id}` 的资源行 `.v2d-rrow a[data-pan-kind]` 直接含真实网盘链接；封面 `meta[og:image]`、标题 `meta[og:title]`（去掉" - 爱盼"）、简介 `meta[name=description]`。卡片 `.v2-cd`（封面在 img src，不是 background）。curl 必须加 `--compressed`（站点返回 zstd/gzip）。
3. **网盘展开/播放直接照搬 影视/网盘/4K指南.js（784 行精简模板）**：detail 用 `getDriveInfoByShareURL` → `getDriveFileList(shareURL,"0")` + `getAllVideoFiles` 递归 → episodes（playId=`shareURL|fid|base64({sid,t,p,e})`）+ `processScraping`/`getScrapeMetadata`；play 用 `getDriveVideoPlayInfo(shareURL,fileId,routeType)` + 弹幕/观看记录。`page|||`/`share|||` 前缀走 parse:1 兜底。这样宿主侧网盘 SDK 链路完全复用，零风险。
4. filters 用官网筛选表单的真实值（res/genre/year/region/sort），`category()` 把 type_id 当 query string 解析后与 filters 合并传给 list API。

**SDK 返回结构坑（爱盼网盘 v1.0.2）**：`OmniBox.getDriveVideoPlayInfo` 的 `url` 字段在文档里是 **string**，但很多脚本按 `Array.isArray(playInfo.url)` 处理——宿主实际返回 string 时 `urls=[]`，宿主报「未获取到播放地址」。稳妥写法同时兼容三种：`playInfo.url` 为 string / `playInfo.url` 为 `{name,url}[]` / `playInfo.urls` 数组。参考 影视/网盘/影搜.js:360 与 剧迷115.js:993。

**「已拿到直链却报未获取到播放地址」真凶 = 可选 API 无能力检测（爱盼 v1.0.3，重要）**：v1.0.2 曾以为根因是 url 类型 + parse:1 fallback，用户实测**仍报错**。用户日志给出决定性证据：`[爱盼][play] SDK返回 url类型=object 数组=true`（说明 `getDriveVideoPlayInfo` 已成功返回直链！）紧接着 `[ERROR] OmniBox.addPlayHistory is not a function`。根因是 play 在拿到直链后调用 `OmniBox.addPlayHistory(...)`，**宿主没有这个 API，同步抛 TypeError 冒泡到外层 catch → 返回空 urls → 宿主报「未获取到播放地址」**。排查口诀：宿主报「未获取到播放地址」时，先看日志里 SDK 是否已返回 url——若 url 已到手却报空，必是拿到直链之后的代码（观看记录/弹幕/日志）抛异常。修复：
1. **所有可选宿主 API 必须能力检测**：`if (typeof OmniBox.addPlayHistory === "function") {...}`，并用 `Promise.resolve(fn(...)).then().catch()` 包住，整个块再套 try/catch，绝不让增强功能的异常冒泡到 play 主流程。getDanmakuByFileName/getScrapeMetadata 同理（已用 allSettled）。
2. **parse:1 兜底对多数宿主无效**：skill 规则明说 parse=1 仅 ok影视 app 有效，其他客户端通常忽略。用户实测 v1.0.2 的 parse:1 fallback 照样报错。fallback 统一 **parse:0**（对齐人人电影.py）：`{urls:[{name:'打开网盘',url:shareURL}],parse:0}`。
3. **playId 对齐人人电影.py 的 JSON 格式**：`{kind:"drive-file",shareURL,fid,name,routeType,...}`（JSON.stringify），`routeType` 在 detail 阶段按线路编码进去（多线路 `${displayName}-${routeType}`），play 用 `parsePlayId()` 解析、`routeType = meta.routeType || resolveRouteType(flag)`；兼容旧 pipe+base64 与 share|||/page|||。人人电影.py detail:811-845 / play:885-951 是权威参考。
4. 注意 `DRIVE_TYPE_CONFIG`/`SOURCE_NAMES_CONFIG` 是 `splitConfigList()` 返回的**数组**，判断用 `.includes()`，别用 `.split(";")`（曾报 `DRIVE_TYPE_CONFIG.split is not a function`）。
验证：vm 注入「宿主无 addPlayHistory」场景必须仍拿到直链——这是决定性回归测试（/tmp/test_aipan_v103.js）。

## 35. 「自动选线」= 直链优先 + 实测延时，且必须给探测设整体预算与宽限期

采集站一集常有 10+ 条线路，画质/速度差异极大，用户想要「打开就自动挑最优」。两个易错点：

**不要用「按序容灾」冒充「自动选线」**。movie360.js 的「智能线路」是 `|||` 串行试，第一个成功即返回——它省时间但挑的是「最先成功」而非「最好」，慢线路排前面就吃亏。真正的自动选线必须**并发探测 + 打分排序**。

**探测必须有整体预算，且攒够就收尾**，否则首帧被最慢线路拖死（实测 4 并发 × 2s 超时，全量探测要 4s+，用户体感就是「点了半天不出画面」）：

```js
// 攒够 PICK_MIN_HITS 条直链 → 立刻返回
// 首个直链出现后再等 PICK_GRACE 毫秒 → 收尾（给并发中快完成的留机会）
// 到 PICK_BUDGET 硬截止 → 用已有结果排序
const check = () => {
  const hits = results.filter(r => r && r.ok && Number(r.parse) === 0 && r.url).length;
  if (hits >= PICK_MIN_HITS) return finish();
  if (firstHitAt && Date.now() - firstHitAt >= PICK_GRACE) return finish();
  if (Date.now() >= deadline) return finish();
  if (results.length >= candidates.length) return finish();
  pollTimer = setTimeout(check, 60);
};
await Promise.race([donePromise, Promise.all(workers).then(() => finish())]);
```
配套 `withDeadline(promise, ms, fallback)` 单请求兜底，避免一个卡死请求拖住整个 worker。

**打分口径**（实测可用）：
- m3u8 成功且首个 ts 分片可下：`10000 - min(ms, 8000) + 1200`
- m3u8 manifest 可下但分片失败：`200`（几乎等于不可用）
- mp4/mkv 直链 Range 头部可下：`9000 - min(ms, 8000)`
- 页面型兜底（只能 parse:1 交播放器嗅探）：`900` / `50`
- 排序键：`parse=0 优先` → `score 降序` → `routeOrder` → `sid`（后两者保证同分时结果稳定可复现）

**返回结构**：`url`/`flag` 给最优，`urls` 给全部可用备选（已排序），这样最优线路临时挂掉时播放器还能手动切。注意 `parse` 要按最终 URL 是否直链媒体重新判定（`isDirectMedia(finalUrl) ? 0 : probe.parse`），不能沿用页面型候选的 1。

**缓存按候选粒度**（`cacheKey("pick", url|from)`），不要按整集缓存：同一集换集号时 URL 变，按 URL 缓存能跨集复用同一线路的测速结果。实测首次 1.7s、重复播放 0.5s（全命中缓存）。失败结果缓存要短（60s），否则一次网络抖动会把线路长期判死。

**开关与调参**：`AUTO_PICK` 默认开、线路数/并发/超时/预算/宽限/命中阈值全部走 env，单线路时不必探测（`sources.length > 1` 才加）。用户明确说「删除自动选线」时，连带删掉所有探测常量和死代码，别留半套。

## 36. Next.js App Router 站点的加密 API 逆向：先扒 chunk 里的 clientConfig，再自己发请求

实战样本：`fktv.me`（FKTV / 凡客TV），2026-11 站点整体改版，旧脚本的 HTML 解析（`let movieId` / `var links` / `.meta-wrap`）全部失效，页面里搜不到任何数据，只剩 RSC flight。

### 判定信号
- 页面无 `__NEXT_DATA__`，HTML 里出现 `self.__next_f.push(...)` 大段转义字符串 → App Router flight。
- 接口响应是密文（`Content-Type: application/octet-stream`，body 不是 JSON 也不是 HTML）。
- 站点静态资源里能搜到 `apiBaseUrl` / `apiKey` / `clientConfig` 字样。

### 逆向路径（按序执行，不要跳）
1. 抓首页 raw HTML，提取所有 `/_next/static/chunks/*.js` 地址，批量下载。
2. `grep -l 'apiBaseUrl\|apiKey\|encrypt\|CryptoJS' chunks/*.js` 定位 API 客户端模块。
3. 该模块里通常硬编码 `{apiBaseUrl:"/ysapi", apiKey:"<16位>"}`，并且同时包含 routes manifest（真实前端路由表）与 URL 拼装函数（筛选/分页段的固定顺序）。
4. 请求体是 `AES-128-ECB(PKCS7).encrypt(JSON.stringify(payload), apiKey)` 的 base64；响应同理，先看首字符是不是 `{`/`[`，不是就解密。
5. payload 里的设备标识往往有服务端校验（字符集 + 长度）。字符集从 chunk 里那段 `B(len)` 随机函数原样抄，长度照抄；随便凑一串 hex 会返回 `errorCode 2001 设备信息错误`。

### Node 侧落地
```js
const crypto = require("crypto");
function aesEncrypt(text, key) {
    const c = crypto.createCipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
    return Buffer.concat([c.update(String(text), "utf8"), c.final()]).toString("base64");
}
```
`iv` 传 `null` 即可，Node 会自动做 PKCS7 填充；不要引 crypto-js，仓库里没必要为这一个算法加依赖。

### 请求层必须用原生 https，不要用宿主 `OmniBox.request`
这类接口要求精确的自定义头（`version` / `deviceType` / `time` / `shareCode` / `channel` / `ip`）和 `application/octet-stream` 的二进制语义。宿主 `OmniBox.request` 对自定义头的透传不保证（同 SNI 那次教训一样），稳妥做法是：
- 写一个 `rawRequest(url, {method, headers, body, timeout})` 用 `https.request` 自己发；
- `fetchJson` 里先走 `rawRequest`，catch 后再回退 `OmniBox.request`（双通道，宿主环境异常也能跑）。
- 验证方式：vm 里把 `OmniBox.request` 改成 `throw new Error('不可用')`，五方法仍然全通 → 证明原生通道独立可用。

### 播放地址的取值顺序
1. 优先 `playback_v2.video_lines[].h264.url`（`/m3c`、`/m3v` 等签名路径），拼站点前缀即为可直接播的 m3u8；签名带 `time/rand/sign/uid` 且约 3 小时过期 → **play 不能缓存**。
2. `m3u8_url_source` 是 CDN 裸路径，**缺签名参数直接 403**，不能当兜底。
3. `play_links[].m3u8_url` 是同源另一套入口，可作兜底。
4. 落地前必须实测 m3u8 / key / ts 三件套的 CORS 与状态码；本例 `access-control-allow-origin: *` 全开、AES-128 客户端可解 → `parse=0` 直返，不需要写代理。注意测 CORS 时要带 `Origin` 头，否则 CloudFront 不返回该响应头，会误判成「没开 CORS」。

### 换集方式
这类站常没有独立 play 接口（`movie/play`、`movie/playInfo` 全返回「接口未实现」）。正确做法是**同一个详情接口带分集 id 再请求一次**：`movie/detail {id, link_id}` 就返回该集的 `playback_v2`。所以 `detail()` 一次性给全部集，`playId` 只编码 `movieId + linkId + line`，`play()` 再请求一次即可。

### 封面坑
详情/列表里同时有 `img_x`（`.bnc`，加密格式，`Content-Type: application/octet-stream`，magic `f3 b4 5f db`，浏览器渲染不出来）和 `img_x_source`（正常 `.png`/`.jpg`）。**必须优先取 `*_source`**，并对 `.bnc` 后缀做显式排除，否则整站封面全白。

### 搜索与分类共用一个接口时的参数陷阱
本例 `movie/search` 同时承担分类列表、筛选、关键词搜索。关键词搜索时**不能带 `position`**（带上直接 0 条）；而分类列表必须带 `position`。`cat_id` 与 `position` 同时传不冲突。这类「一个接口多种语义」的情况，写 `category()` / `search()` 时要把参数集分开构造，不要图省事复用同一个 body 拼装函数。

### 筛选值以官网 filter 页为准
官网分类页 `/channel/{position}` 只有板块标题 + 「更多」链接，真正的筛选面板在 `/channel/filter/position/{position}`。年份、语言、排序的可选值要从这个页面抓 `href` 与锚文本配对，不要自己猜（本例语言是 `language/1..8` 数字编码，直接传中文也能命中，但数字更稳）。

## 37. 「官网有 4K、脚本没有」= 画质不在采集接口里，而在站点的解析链路上

实战样本：`tv.lxyy.club`（洛雪TV），用户反馈「为什么没有 4K 线路？官网是有的」。

### 先分清两种「线路」
- **采集线路**：`/api/proxy.php?action=detail` 返回的 `episodes[].url` 是**平台播放页**（腾讯/爱奇艺/B站/优酷的网页）。清晰度由平台决定，采集站不参与，所以这类线路永远拿不到 4K。
- **解析线路**：官网右侧「解析线路」面板（洛雪4K / 蓝光 / 臻享 / 789 / 麒麟 / 蝉窨）。作用是把平台播放页交给第三方解析接口，换回带签名的 4K/HDR 直链。**4K 只存在这条链路上。**

旧脚本只有采集线路 + `sniffVideo` + 跨源 m3u8 兜底，嗅探出来的是平台自身给的清晰度（多为 720p/1080p），所以用户体感「没有 4K」。

### 四段链路（缺一段都拿不到直链）
```
1) POST /api/playback-session.php                    → { csrf } + set-cookie: sg_playback_access
2) GET  /api/proxy.php?action=detail&id=&source=      + X-CSRF-Token + Cookie  → episodes[].playback_grant
3) GET  /json-player.php?route=&url=&source=&grant=   + Cookie                  → HTML 里的 data-authorization
4) POST /api/json-parse.php {route,url,source,authorization} + Cookie           → { success, format, url }
```
关键点：
- **第 2 步不带 csrf+cookie 时 detail 正常返回，但 `playback_grant` 字段直接缺失**——不会报错，最容易误判成「站点没这个功能」。所以要先对比带/不带 cookie 的两次响应字段。
- 第 3 步无 cookie 时 `data-authorization` 为空，HTML 里 `data-authorization-error` 会写「请从本站影片播放页打开」。
- 第 4 步无 cookie 时 403 `缺少播放授权，请重新打开本站播放页`。

### 授权复用语义（决定要不要缓存、能不能重试）
- `csrf + cookie` 会话：约 24 小时，可进程内复用（20 分钟内存续期足够）。
- `playback_grant`：绑定「集」，同一会话内重复取结果稳定，**可复用**。
- `data-authorization`：**单次**。二次提交同一 authorization 返回 `播放授权已使用，请重新解析`。所以每次 play 都要重新走第 3 步，不能缓存 authorization。

### format 三种取值的真实含义（必须实测，不能只看字段名）
| format | 实测表现 | 处置 |
|---|---|---|
| `hls` | `200 application/vnd.apple.mpegURL`，`#EXTM3U`，CORS `*` | 直接 `parse=0` |
| `dash` | `200 application/octet-stream`，body 是 `<MPD ...>`（`.mpd`） | 直接 `parse=0`，但**`isDirectMedia` 必须加 `.mpd` 后缀**，否则会被当 HTML 页丢掉 |
| `native` | 302 跳转后 `402 Payment required / DEPLOYMENT_DISABLED` | **跳过**，当直链返回只会让播放器报错 |

### 线路 × 平台矩阵必须实测再决定「给谁生成线路」
本例（`official_musbpyqz` = 洛雪4K，官网 `player_codes=[qq,bilibili,rrmj,hmdj]`）：

| 平台 | 洛雪4K | 说明 |
|---|---|---|
| qq（腾讯） | hls 4K MAX ✅ | |
| bilibili | dash 4K（.mpd）✅ | |
| mgtv（芒果） | 4K·HDR ✅ | |
| youku（优酷） | **noauth** ❌ | 官网画质表也写「优酷 720P」，player_codes 不含 youku |
| qiyi（爱奇艺） | **noauth** ❌ | 同上 |

结论：**只对 `player_codes` 覆盖的平台生成官方线路**，否则详情页会刷出一堆点进去就失败的死线路。用 `OFFICIAL_GROUPS` 这类白名单控制，比全量生成再运行时失败体验好得多。

### 线路命名与排序
- 线路名用 `解析线路名·平台代码`（如 `洛雪4K·qq`、`蓝光·bilibili`），一眼能看出「这是解析线路」且知道对应的平台。
- 官方线路**排在最前**，与官网「洛雪4K > 4K60帧 > 其它官采 > 普通线路」的优先度一致。
- 统计集数时只能用采集线路算，别把官方线路（同一批集的复制品）算进去，否则「全 168 集」会变成「全 840 集」。

### play 的降级顺序
```
直链判断(isDirectMedia) → 官方解析(指定线路优先，未指定则按平台白名单顺带升级) → sniffVideo → 跨源 m3u8 兜底 → parse:1
```
- 未指定解析线路（用户点的是采集站原始线路）时，如果平台在 `OFFICIAL_GROUPS` 里，也顺带走一次解析升级画质；不在白名单就**直接跳过**，避免每次播放多打 4~5 次注定失败的请求。
- `sniffVideo` 的 Referer 必须匹配被嗅探页面本身的 origin，否则平台页 Referer 校验失败嗅探不到（旧版已有此逻辑，别改掉）。

### 排错线索
- `proxy.php` 高频调用会返回 `{"message":"未知操作","success":false}` 并进入冷却，之后连 `action=config` 都失败（其它接口正常）。已有节流（`LXYY_PROXY_MIN_INTERVAL`）+ 冷却（`LXYY_PROXY_COOLDOWN`）就别绕过它。
- `/api/proxy.php?action=detail` 直接 curl 常吃 Cloudflare 502（`lxyy.club | 502: Bad gateway`），批量探测脚本要加节流 + 重试，否则矩阵测试会大量假阴性。
- 抓路由表最快的方式：直接读站点 `/api/proxy.php?action=config`，里面有 `official_routes`（含 `type: json|iframe`、`player_codes`、`official_only`）——`type=iframe` 的没有 json 解析接口，别浪费时间。

## 38. 授权类接口的会话必须跨进程共享：宿主 detail / play 是两次独立执行

实战样本：洛雪TV（现「洛雪」）v2.2.1 → v2.2.2。本地 vm 测试 4K 全通，用户一上宿主就报：

```
[lxyy] 官方解析 会话就绪 csrf=be16ac187e cookie=有
[lxyy] 官方解析 洛雪4K 无授权: 请从本站影片播放页打开
[lxyy] play 开始嗅探 bilibili … 嗅探失败
[lxyy] play 嗅探成功 https://upos-hz-mirrorakam.akamaized.net/…
```

即**掉了 4K，退化成嗅探平台页（1080p）**。

### 根因
宿主的 `detail()` 和 `play()` 是**两次独立进程调用**，不共享模块内存。而这类站点的 `playback_grant` 是**绑会话**的：

| 场景 | 结果 |
|---|---|
| A 会话 + A 的 grant | ✅ OK |
| B 会话 + A 的 grant（宿主真实情况） | ❌ `请从本站影片播放页打开` |
| B 会话 + 空 grant | ❌ 同上 |
| B 会话 + B 的 grant | ✅ OK |

`detail()` 里拿到的 grant 被编进了 playId，`play()` 里新建会话后拿它去换 authorization，必然被拒。**本地单进程 vm 测试两个方法共享内存，所以永远是通的——这是最容易踩的假阳性。**

### 修法（两条，都要）
1. **会话落宿主缓存共享**：`OmniBox.setCache("lxyy:playback_session", {csrf, cookie, at}, 1200)`，`ensurePlaybackSession()` 先查内存 → 再查宿主缓存 → 都没有才新建。这样 detail 建的会话 play 能复用。
2. **授权缺失时自愈**：拿到 `data-authorization` 为空（或 `data-authorization-error`）时，强制 `ensurePlaybackSession(true)` 建新会话 → 用当前会话重新取 grant → **同一线路重试一次**。注意刷新后要把局部 `session` 变量也换成新对象，否则重试还在用旧 cookie。

两条叠加：有缓存走第 1 条（少一次建会话），缓存不可用/会话过期走第 2 条（多两次请求但能通）。

### 验证方法（必做）
必须模拟「两个独立 vm 实例 + 共享一个缓存后端」：

```js
const sharedCache = new Map();
function makeSpider() { /* 每次新建 vm context，getCache/setCache 指向 sharedCache */ }
const p1 = makeSpider(); await p1.detail(...);        // 进程1
const p2 = makeSpider(); await p2.play({ playId });   // 进程2
```
再跑一遍把 `getCache` 恒返回 null 的版本，验证第 2 条自愈路径也通。单进程测试通过**不能**作为交付依据。

### 顺带一条：改脚本名要连测试一起改
`git mv` 改文件名后，仓库 `tests/*.test.js` 里 `path.join(repoRoot, ..., "旧名.js")`、`{ filename: "旧名.js" }`、`@name`/`@downloadURL` 正则全部失效。改名前先 `grep -rn "旧名" tests/`，一次改完。

### 排错补记：MPD 分片 403 多半是 `&amp;` 未解码的测试误判

排查 B站 4K DASH（洛雪4K/蓝光）时，手动从 MPD 的 `<BaseURL>` 里正则提取分片 URL 去请求，得到 403 `AccessDenied`：

```xml
<Error><Code>AccessDenied</Code><EC>403005000</EC></Error>
```

一度以为 4K 直链是坏的。真相：MPD 是 XML，BaseURL 里的查询串写成 `a=1&amp;b=2`，**正则提取拿到的是原始字符串，直接请求会被服务端拒绝**；真正的 DASH 播放器用 XML 解析器，会自动把 `&amp;` 解码成 `&`，请求的是正确 URL。

```js
const dec = (s) => String(s).replace(/&amp;/g, "&").replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").replace(/&quot;/g, '"');
const url = dec(baseUrlFromMpd);
```

解码后同一分片实测 `200 video/mp4`，用 `Range: bytes=0-1023` 得 `206`（单分片 2.5GB，播放器本来就是按 Range 分段读）。

两条经验：
1. **别用 Buffer 收集 DASH 分片来测可播性**：单分片可达 GB 级，node `https.request` 攒 body 必然超时（我因此连着跑了几个 60s 超时后台任务）。正确做法是用 `curl -r 0-1023 -o /dev/null -w '%{http_code} %{content_type} %{size_download}'` 或 `HEAD`，只看状态码和头。
2. **MPD/dash 可播性判断顺序**：MPD 本身 `200` + `<MPD>` + `acao:*` → BaseURL 解码后 `Range` 请求 `206/200` + `video/mp4` → 有 `ContentProtection/cenc/pssh` 才是 DRM（本例无，真 3840×2160 / 21.76Mbps 无加密）。三步都过就是真可播，不需要给 parse=0 加任何 header 或代理。

## 39. 4K 只有 DASH(.mpd) 一种格式，但宿主可能不支持 DASH → 多备选返回

实战样本：洛雪 v2.2.2 → v2.2.3。宿主日志：
```
[lxyy] play 官方解析命中 线路=洛雪4K format=dash https://hc.fuyingapi.top/bz/4KCache/....mpd
[系统] 视频加载失败
```
4K 直链本身没问题（MPD 200、分片解码后 206、真 3840×2160 无 DRM，见 #38 补记），但宿主播放器加载不了 `.mpd`。

### 先确认这是端能力问题，不是链接问题
仓库 `影视/颜色/HStream.js:1523` 有一行现成注释：
```js
// TVBox / UZ / CatVod 端普遍不支持 DASH(manifest.mpd)，这类端只下发 mp4
const mp4Only = ["tvbox", "uz", "catvod"].indexOf(clientFrom) >= 0;
```
说明这是已知的宿主端能力差异。B站 4K 的特殊之处：**只有 DASH 一种可播格式**——
- 洛雪4K / 蓝光：`format=dash`（.mpd）
- 麒麟：`format=hls`，但 URL 是一次性签名，**5 秒后 404**（实测延迟 0s→200、5s→404）
- 臻享 / 789：`format=native`，302 后 `402 Payment required` 付费墙

所以没法简单地「换个 hls 线路顶上」。

### 修法：urls 多备选，4K 优先 + 兼容兜底
`play()` 命中 `format=dash` 时，不只返回 `.mpd` 一条，而是：
```js
const resultUrls = [{ name: official.routeName, url: official.url }];  // 4K DASH 保持第一位
if (official.format === "dash") {
  const compat = await sniffCompatible(meta, header);  // 嗅探 hls/mp4
  if (compat && compat.url && compat.url !== official.url) {
    resultUrls.push({ name: `${meta.g}·兼容`, url: compat.url });
  }
}
return { urls: resultUrls, flag: official.routeName, parse: 0, header };
```
- 支持 DASH 的端：用第一条，照常播 4K，零损失。
- 不支持 DASH 的端：第一条失败后自动降级到 hls/mp4，从「加载失败」变成「能播（可能非 4K）」。

`sniffCompatible()` 只调 `OmniBox.sniffVideo`，**不要在里面调 `findDirectFallback()`**：跨源兜底是多轮 proxy 请求、可能触发站点限流，且按剧名搜出来的资源未必是同一部，不适合当兼容备选。嗅探返回 `.mpd` 时也跳过（与官方线路重复）。

### 注意 parse 语义
`format=dash` 和 `format=hls` 都是 `parse=0`（都是可播直链，只是编码/封装不同）。不要因为宿主不支持 DASH 就把 DASH 退回 `parse=1`——`parse=1` 只有 ok影视 app 会嗅探，其它端直接忽略，那样连 4K 支持端都播不了。

### 回归要点
- 场景1：4K dash + 嗅探到 hls → `urls` 应为 2 条，第 1 条 `.mpd`，第 2 条 `.m3u8`。
- 场景2：嗅探失败 → 只返回 4K 单条（不报错、不空 urls）。
- 场景3：嗅探返回 `.mpd` → 不重复添加。

## 40. 「假 master」m3u8 交给播放器 403：session 由服务器现场签发，必须服务端展开到媒体列表

### 现象
MPV 报：
```
[ffmpeg] https: HTTP error 403 Forbidden
[stream] Failed to open https://jimaoys94.com/public/playback/<hash>/smart.m3u8
```
本地 curl 穷举（裸请求/各种 UA/Referer/Origin/ffmpeg UA/Range/Client-IP 头）**全部 200**，无法复现。

### 根因
`smart.m3u8` 是「假 master」，189B，只有一行 `#EXT-X-STREAM-INF:BANDWIDTH=1`，指向
`/public/playback/<hash>/smart.m3u8?session=<64hex>` 子列表（含绝对 ts，mujizybf04.com）。
- 这个 session 由**脚本服务器请求 master 时现场签发**，有时效、可重复用、不绑 IP/XFF。
- 用户报的 403 URL 恰好是**不带 session 的 master**——脚本把 master 原样交给了播放器，
  播放器侧拿不到有效 session → 403。
- 关键：`expandMasterM3u8()` 只在**主链路 isDirectMedia 直链分支**调用了；而
  嗅探成功分支、`findDirectFallback()` 跨源兜底分支、`sniffCompatible()` 兼容备选分支
  都直接返回原始 m3u8 不展开——不带 session 的 master 正是从这几条路径漏出去的。

### 修法（洛雪.js v2.2.4）
1. `expandMasterM3u8()` 从「展开一层」改为**深度展开**：`for depth<4` 循环 + `seen` Set 防环，
   每层 `nodeRequest` 取内容，只要还含 `#EXT-X-STREAM-INF` 就继续提取第一个变体 URL
   （绝对优先，相对用 `new URL(childRel, current)`），直到返回含 `#EXTINF` 的媒体列表。
   异常时返回当前层（不返回原始 master），保证绝不把未展开的假 master 交出去。
2. **所有返回 .m3u8 的路径统一展开**：嗅探成功分支、findDirectFallback 分支、sniffCompatible
   分支，在 `return` 前都先 `finalUrl = await expandMasterM3u8(finalUrl, header)`。

### 教训
- 排查「本地 curl 全 200、用户端 403」时，别只盯着 header——先看**返回的 URL 是不是完整终态**：
  master/清单类 URL 可能每次请求动态生成带签名的子地址，签名只在签发服务器侧有效。
- 一个「展开」辅助函数如果被多处调用，务必检查**每一条返回路径都调用了它**；只在主链路调用，
  其它 fallback 路径会把未展开的原始 URL 漏给播放器，形成「有时能播有时 403」的怪现象。

## #41 芒果TV直链拒绝 Referer/Origin（v2.2.5，洛雪.js）
- 用户 MPV 403：`https://pcvideoaliyunott.titan.mgtv.com/.../x.m3u8?pm=...&mac_id=...&uid=mgtvmac...`
- **决定性实测**：mgtv 直链裸请求 / 只带 UA / 空 Referer / 只 Origin 全 **200**（m3u8 249834B、ts 分片 1612852B）；
  带**任意 Referer**（tv.lxyy.club / www.mgtv.com / 甚至别的）或浏览器 UA + Referer 组合 → **403**（238B text/html）。
- 根因：`pm=` 签名里已含设备指纹（mac_id/uid/version/chs/vc 等），芒果把额外 Referer/Origin 视为盗链。
  脚本 play() 默认 header `{"User-Agent":UA,Referer:HOST+"/"}` 正是罪魁——和 jimaoys（session）、腾讯（无签名）都不同。
- 修法：新增 `mediaHeader(url, baseHeader)`，命中 `/(^|\.)mgtv\.com$/` 的域名就删除 header 里所有 Referer/Origin
  （大小写不敏感）。**所有返回媒体直链的路径**（isDirectMedia 直链 / 官方解析 / 嗅探成功 /
  findDirectFallback 跨源兜底 / sniffCompatible 兼容备选）统一 `mediaHeader(finalUrl, header)` 后再交给播放器。
- 教训：同一站点不同平台的 403 可能是不同机制——腾讯是 CDN 签名、jimaoys 是动态 session、芒果是**拒绝 Referer**。
  排查要先复现「带什么 header 200、带什么 403」的矩阵，别一概归为时效/IP。

## #42 洛雪 jimaoys 裸 master 二次 403：宿主沙箱网络差异 + 精准判定（v2.2.6）
- 现象：v2.2.4 已做深度展开，但用户宿主里 MPV 仍报 `Failed to open https://jimaoys94.com/public/playback/<hash>/smart.m3u8`（不带 session 的裸 master）。
- 根因：`expandMasterM3u8` 在宿主沙箱里 `nodeRequest`（原生 https）访问 jimaoys94 失败，异常/catch 分支 `return current`，把**未展开的裸 master** 交给了播放器。本地 curl 展开链完全正常（master→带 session 子列表→绝对 ts），是**宿主与本地的网络环境差异**，不是脚本逻辑错。
- 修法三件套：
  1. 双通道取文本：`fetchMasterText()` 先 `nodeRequest`，失败回退 `OmniBox.request`（返回 `{statusCode,headers,body}`），两通道都不通才返回 null。
  2. 精准判定 `looksLikeFakeMaster(url)`：域名 `/jimaoys\d*\.com$/` 且 search 无 `session=` 才是裸 master。
  3. 请求失败时按域名区分：**假 master 返回 null**（转嗅探/parse=1 兜底，绝不给播放器），**其它真直链返回原 URL**（我们读不到不代表播放器不能播，保留机会）。一开始图省事「请求失败一律 return null」，被 compat 测试抓到把 akamaized 真直链也毙了。
- 教训：①宿主沙箱网络与本地不同，任何依赖原生 https 的关键路径都要准备 `OmniBox.request` 兜底；②「展开失败」不能一刀切，要按域名特征区分「必须拦截的坏 URL」和「可以放行的真直链」；③单进程本地测试通 ≠ 宿主通，扩展测试要模拟宿主通道失败场景。

## #43 洛雪 qiyi 线路嗅探失败播不了：平台级解析线路要按实测白名单生成（v2.2.7）
- 现象：用户日志「唐朝诡事录 qiyi 线路 svip.qlplayer.cyou 嗅探失败 run video_sniffer: exit status 1，芒果正常」。
- 根因：`OFFICIAL_GROUPS` 默认 `qq;bilibili;rrmj;hmdj;mgtv` 不含 qiyi → detail 不给爱奇艺生成官方解析线路、play 点原始线路时 `tryOfficial` 因 group 不在白名单直接返回 null，只能靠嗅探；嗅探一失败就没有直链。芒果在列表里所以正常。
- 实测爱奇艺走官网解析接口（`json-player.php`+`json-parse.php`）各线路结果：
  - 蓝光 official_muh2fkp2 → hls `hc.fuyingapi.top/iqy/Cache/*.m3u8` **裸/带 header 都 200 可播**
  - 789 official_mwieue15 → hls `ssl.data.m3u8cache.com/m3u8.php?...` **200 可播**
  - 洛雪4K → noauth「请从本站影片播放页打开」；臻享 → 302 付费墙；麒麟 → 502；蝉窨 → `api/json-manifest.php` 中转 403。全是死线路。
- 修法：
  1. `OFFICIAL_GROUPS` 加 qiyi。
  2. 新增 `OFFICIAL_GROUP_ROUTES = { qiyi: ["official_muh2fkp2","official_mwieue15"] }` 平台→路线白名单 + `officialRouteAllowed(routeId, groupCode)`。
  3. `parseOfficial` 的 routeIds 过滤与 `buildOfficialSources` 统一改用 `officialRouteAllowed()`，只生成实测可播的线路。
- 教训：①同一套官方解析接口对不同平台可用性差异极大（洛雪4K 只覆盖 qq/bilibili/rrmj/hmdj），不能因为「某线路对 A 平台是 noauth」就把 B 平台也排除在官方解析之外——要按平台分别用实测白名单放行可播线路；②嗅探失败不是终点，先确认该平台有没有官方解析直链；③`@description` 里早期写的「优酷/爱奇艺实测洛雪4K noauth 所以不生成」是过度泛化，实际是洛雪4K 这条路线 noauth、蓝光/789 可用。

## #44 【全局强制规则】所有脚本必须出宿主面板日志（2026-11-28 用户明确要求）
- 用户要求（原话）：「后面所有的脚本我都需要它出日志，方便我诊断。」
- 执行标准（已同步写入 SKILL.md 第 6 节，所有后续脚本开发/修改都必须遵守）：
  1. 宿主面板只采集 `OmniBox.log(level,message)`，主链路日志必须调用它；只写 stderr/console.log 的脚本在面板里等于没日志。
  2. stdout 绝对不能写（runner 传 JSON 响应，见 #31）。
  3. 推荐双写：`log()` = stderr + `Promise.resolve(OmniBox.log(...)).catch()`（fire-and-forget，不 await）；handler 返回后的异步回调用纯 stderr 的 `logStderr()`。
  4. 新写/改任何脚本，交付前确认：home/category/detail/search/play 每个入口都有真实 `OmniBox.log` 调用（或等价双写 log），否则不算完成。
  5. 本地 fallback 也写 stderr，禁止 console.log 污染 stdout。

## #44b 宿主面板不显示日志：日志只写 stderr 从不调 OmniBox.log（红果短剧 v2.4.5）
- 现象：用户反馈「红果短剧.js 运行的时候不跑日志了」。
- 根因：`log()` 从 bc4dd45 起只写 `process.stderr.write`，从不调用 `OmniBox.log`。宿主调试面板只采集 `OmniBox.log`（javascript-sdk.md:75-100），stderr 只在本地终端 / 流服务日志文件可见 → 面板一条都没有。当初为规避 stdout 污染（#31，异步 `OmniBox.log` 落在 play 返回后被 Go 宿主当播放响应解析报 `json: cannot unmarshal string...`）矫枉过正把日志全挪 stderr。对比洛雪.js 用 `logInfo/logError → OmniBox.log` 所以面板正常。
- 修法：日志双写（红果短剧.js v2.4.5）：
  - 主链路 `async function log(level,msg)`：`process.stderr.write` + `Promise.resolve(OmniBox.log(level,msg)).catch(()=>{})`，**fire-and-forget 不 await**（宿主 log 卡死不拖 handler），失败静默降级；
  - 返回后才触发的异步回调（预热 / 定时清扫）继续用纯 stderr 的 `logStderr()`，绝不走 OmniBox.log，避免时序污染；
  - 任何时刻都不写 stdout。
- 关键平衡：#31 的 stdout 污染要在**主链路同步边界内**用 await log 或 playSafe 兜底解决，不能靠「全局禁用 OmniBox.log」——那会让宿主面板永久失明。v2.4.4 的 playSafe 已经兜住逃逸异常，恢复 OmniBox.log 是安全的。
- 验证：日志双写单测 8/8（宿主 log 抛错不冒泡 / 无 sdk 不崩 / logStderr 不调 OmniBox.log / stdout 零污染）+ 历史 e2e/play/v244/play_stdout 回归全 PASS，stdout=[]。commit b1421b9。

## #45 站点行为会变：假 master 修复不能一刀切丢弃地址（洛雪.js v2.2.8）
- 现象：用户反馈「洛雪.js M3U8 的线路还需要修，不能正常播放」，锁定 jlm3u8/jlplayer 主链路。
- 排查：本地 curl/node 实测 jimaoys 系 `smart.m3u8`（不带 session 裸地址）**现在直接返回可播媒体列表**（`#EXTINF` + 绝对 ts，mpv/ffmpeg/curl/无 UA 全部 200），站点行为已从历史「假 master 需 session」改变。
- 根因：v2.2.6 为修历史 403 加了「假 master 只要读不到内容就 `return null`」——宿主沙箱网络若读不到 jimaoys92，就把地址整个丢弃、一路降级到 parse=1，非 ok影视端必挂。历史补丁在站点行为变化后反成新病根。
- 修法（v2.2.8）：
  1. `expandMasterM3u8` 的 `text==null` 分支改为：只有 `isFakeMaster`（确实读到过假 master、后续半展开中断）才 `return null`；**从未读到内容**时返回原 URL 交播放器自行请求（实测裸地址已可播），保留播放机会。
  2. `parseOfficial` 增加已知死链域名过滤：`edge.tvapp.eu.org`（臻享，302→402 付费墙）、`json-manifest.php`（蝉窨，脚本侧 502）直接跳过转下一线路。
- 教训：①「假 master」这类基于站点行为的补丁要可读到内容再判，读不到时不要武断丢弃地址——播放器可能比你更行；②站点会改版，历史 403 成因（需 session）可能已消失，修复前先实测当前行为，别迷信旧注释；③一刀切 return null 和一刀切 return current 都踩过坑，正解是「读到什么阶段失败」分层处理。
- 验证：master2 12/12（含半展开中断返 null vs 从未读到返原 URL 两条决定性用例）、m3u8 4/4、仓库 12/12、4K端到端 9/9、compat 6/6、mgtv 8/8、跨进程全 PASS，node --check 通过。

## #46 采集站禁用服务端搜索（wd 被忽略）：识别 + 客户端本地过滤降级（最大资源 v1.0.1）
- 现象：用户反馈「最大资源.js 和小蜜蜂影视.js 一样，搜出来视频和主题没关系」。
- 决定性实测：默认 zuidapi `https://api.zuidapi.com/api.php/provide/vod`，`ac=list&wd=<任意词>` 返回的 md5 与「哈利波特/蜘蛛侠/NBA/不存在的词」完全一致，first 恒为固定最新列表。穷举全部无效：参数名(wd/keyword/key/q/name…)、大小写、GBK、POST、通配符、ac=search/vodsearch、/search 路径、随机参数破缓存——主站搜索页 `/index.php/vod/search.html` 还要验证码。而 `ac=videolist&pg=N` 分页正常（20条/页、total=126403、字段全）、`ac=detail&ids=` 批量详情正常。与小蜜蜂（前端参数名写错，改对即可）病根完全不同：这是采集站根本不提供搜索。
- 修法（最大资源.js v1.0.1）混合方案：
  1. 仍先试服务端 `ac=list&wd=`，兼容其它支持搜索的采集站；
  2. **命中比例判定**：`rawList` 中含关键词的比例 <50% 判为 wd 无效（单条命中不够——最新列表每天有 NBA 赛事恰好含词，曾误判）；
  3. 无效则降级 `localFilterSearch`：并发（12）拉多页（默认60页）`ac=videolist`，按片名/副标题/演员/导演/分类匹配，`vod_id` 去重；`_silent` 内部控制参数不拼进 URL/不刷日志；
  4. 无命中返回空列表，绝不返回无关最新结果（用户核心诉求）；
  5. `videoMatchesKeyword` 对拼音字段 `vod_en` 仅当关键词是≥4位纯英文时做词边界匹配——否则 "nba" 会误命中 "yulebaifenbai" 里的 fen-bai（真实网络踩过）。
- 关键教训：①采集站「支持 ac=list」≠「支持 wd 搜索」，务必实测 wd 是否被忽略（比对不同词的 md5/first）；②判断服务端搜索是否生效用命中比例而非「是否有任一条命中」；③本地过滤可行前提=videolist 分页+字段完整，200页4000条约9秒；④拼音/英文缩写字段做子串匹配极易误命中，中文站要加词边界或限制纯英文长词。
- 验证：单测10/10（模拟 wd 被忽略，含"无关最新列表被剔除"/"不存在词返空"）+ 真实网络4/4（NBA 命中59条全部含词、不存在词返空、命中结果可 detail）+ home/category/detail/play 冒烟全 PASS，node --check 通过，stdout 零污染。commit fd09160。

## #47 聚合源被注释平台「能不能救活」：逐平台全链路实测，别凭注释判断
- 场景：短剧聚合.js 9 个平台被注释掉，头部注释笼统写「域名已挂」。用户问「注释的能修吗」。
- 正确做法：用脚本自身（vm 加载 + axios 做 OmniBox.request）逐平台跑 `category→detail→play` 全链路，看真实错误码，而不是信注释。实测结果：
  - 百度 api.jkyai.top→404；甜圈 api-v2.cenguigui.cn→DNS ENOTFOUND；锦鲤 api.jinlidj.com→SSL internal error；番茄→空响应；软鸭 soibyy.xingzhige.com→403；围观→接口无数据字段；碎片→oauth2/uuid ECONNRESET；
  - **星芽 app.whjzjx.cn 完全正常**（分类17条/详情/play 返回 qcapp mp4 直链 206 video/mp4）——只是之前被注释里"域名问题"连带误杀；
  - 牛牛域名活着、category/detail 正常，但 episodeList 空，播放地址要走穿山甲 CSJ（AES-128-ECB + HMAC-SHA256，805 行纯 JS 实现），而 CSJ 域名 `csj-sp.csjdeveloper.com` 只有 IPv6 记录，本机无 IPv6 出口（curl status=000）→ 移植也连不上，暂不救。
- 关键教训：①「域名已挂」注释会掩盖仍活着源，救源前必实测全链路；②聚合搜索里某源"消失"先做组合测试（单源/两两/全部），本例星芽单独搜索30条正常、聚合里被挤掉实为超时/limit 竞争，组合测试确认交错逻辑正常；③星芽搜索需先 `initXingYaToken()` 拿 authorization 头，否则接口返回「签名失败 code Unauthorized」——API 直连测试失败要先确认脚本的签名/登录头有没有带；④IPv6-only 域名在无 IPv6 出口环境 = 实质不可达，别浪费时间移植复杂加密。

## #48 「IPv6-only 不可达」也可能是假象：CNAME 别名 IPv4 + SNI 绑定直连（牛牛 CSJ v1.1.6）
- 场景：承接 #47，牛牛 movieDetails 的 episodeList 空，播放地址走穿山甲 CSJ。初判 `csj-sp.csjdeveloper.com` getent 只有 IPv6、本机 curl -6/-4 全 000，认定「IPv6-only 无出口，没法修」——这是误判。
- 认知反转：`getent ahostsv4 csj-sp.csjdeveloper.com.<随机>.queniuck.com`（CNAME 别名）返回十几个 IPv4（183.36.18.49/51/52/55 等）。`curl --resolve csj-sp.csjdeveloper.com:443:183.36.18.51` 请求 → 200 `{"ret":1,"msg":"签名不正确"}`——接口活着，只差签名。
- 正确直连姿势：`https.request({host:<IPv4>, port:443, servername:'csj-sp.csjdeveloper.com', headers:{Host:'csj-sp.csjdeveloper.com'}})`——host 用 IP 绕过本机 IPv6-only DNS，servername(SNI) 保留原域名匹配证书。直接用别名域名会 SSL handshake failure（证书 SNI 不匹配）；axios 做不到这点，必须用原生 https。
- CSJ 签名：AES-128-ECB 加密 body（crypto-js）+ HMAC-SHA256(t+nonce+body, signKey) 作 X-Signature，配 X-Salt/X-Nonce/X-Timestamp/X-Access-Token；登录 token 缓存 50 分钟，多 IP 轮换容错。逐集 `csjEpisode(thirdPlayId, index)` 返回 item，`item.play_url` 或 `video_model.video_list.video_N.main_url`(base64) 即 mp4 直链（实测 Range 206 video/mp4）。
- 详情页修法：牛牛 `episodeList` 空时用 `thirdPlayId`+`totalEpisode` 生成整剧集，playId 内嵌 CSJ 参数 `牛#<index>#<thirdPlayId>`，play 分支解析后走 csjEpisode 取直链，parse:0。
- 另一个坑：牛牛搜索 `searchMovie` 的参数是 `condition.value`（不是 `name`），写错对任何词都返回 0 条；参考 hongguo-web sources/builtin/niuniu.js:664 才确认。
- 关键教训：①「主域名 IPv6-only」先看 CNAME 别名有没有 IPv4；②有 IPv4 但证书 SNI 匹配问题 → host=IP + servername=域名 的原生 https 直连；③playId 内嵌自研协议（`源#参数#参数`）是聚合源把上游复杂签名逻辑延迟到 play 阶段的好模式；④搜索参数名写错也会静默返回空，改对前别急着判「搜索接口挂了」。
- 验证：端到端19/19（4源home各7-8条/4源search全命中/牛牛56-60集+CSJ直链206+分集名string+parse:0/其它3源detail/stdout零污染）+ 仓库12/12 + node --check。commit（v1.1.6）。

## #49 官方 API 封面恒空：从第三方签名图床补 + 网络双通道回退（牛牛 v1.1.7）
- 场景：用户反馈「牛牛主页和详情封面不显示，视频加载不出来」（承接 v1.1.6 已修可播）。
- 封面根因：牛牛官方 API（screenMovie/searchMovie/movieDetails/movieDesc）的 `cover` 字段**恒为空字符串**——站点本身不给封面。但穿山甲 CSJ 的 detail item 有 `cover_image`（byteimg 签名 URL，如 p6-csj-sign.byteimg.com，有效期约7天）+ `cover_image_v2s`（含 main_url/backup_url）。
- 修法：新增 `csjCoverUrl(item)`（v2s 倒序取有效 http URL，否则 cover_image）+ `getCsjCoverCached(thirdPlayId)`（Map 缓存，TTL 1小时）+ `getNiuniuCoverById(id)`（movieDetails 拿 thirdPlayId→CSJ 封面）+ `enrichNiuniuCovers(list,limit)`（列表只补前6个缺图项、4并发，避免每项2请求拖慢首屏）。detail 分支 sid 存在时补 cover；category/search 返回前调用 enrich。封面实测 200 image/jpeg。
- 视频根因：v1.1.6 的 CSJ 用原生 `https.request(host=IP,servername=SNI)` 本地通（206），但宿主沙箱可能禁 socket 级 IP 直连（承接 #42 宿主/本地网络差异）→ play 抛错→playSafe 返回空 urls→用户播不了。
- 修法：csjPost 拆三函数——`csjPostNative`（原生 IP+SNI）+ `csjPostSdk`（OmniBox.request 走 SDK 通道）+ `csjPost`（先 native，非200/无data/抛错则回退 sdk）。双通道都失败才返回空。
- 关键教训：①官方 API 某字段恒空时，先找上游第三方签名资源（CSJ/图床），别只信官方字段；②列表补图务必限流（前N个+并发），否则首屏 N×2 请求会拖垮；③封面签名 URL 有有效期，加缓存但 TTL 要小于有效期；④原生 socket 直连在宿主沙箱可能失败，关键网络路径要 SDK(OmniBox.request) 双通道回退；⑤mock https 测回退时必须 `Object.create(realHttps)` 继承再覆盖 request——直接替换普通对象会让 axios 报 `https.Agent is not a constructor`。
- 验证：真实网络6/6（category/search/detail 封面、play 206、stdout零污染）+ 模拟宿主禁原生socket 4/4（detail 56集有封面、play 经 SDK 回退出 206 直链、有回退日志、home 封面4/7）+ 仓库12/12 + node --check。commit（v1.1.7）。

## #50 字节签名直链拒绝 Referer：play 须显式返回无 Referer header（牛牛 v1.1.8）
- 场景：用户贴宿主日志，脚本侧 play 成功拿到 CSJ 直链（`https://v3-csj-sp.csjdeveloper.com/.../video/tos/cn/...`），但播放器端「加载失败」。
- 决定性实测：完整直链裸请求 200 video/mp4、Range 206、浏览器/mpv UA 200，**带任意 Referer（宿主 tv.lxyy.club / csj / byteimg / 空字符串）一律 403 text/html**。Origin（不带 Referer）200。→ 根因：字节签名直链带 `dy_q` 时间戳鉴权，多带 Referer 反而被判盗链 403（同 #41 mgtv）。
- 修法：play 成功分支原来只返回 `{urls,parse}`，不带 header → 宿主播放器注入默认 Referer → 403。改为显式返回 header：`{urls,parse:0,flag:'牛牛短剧',header:{'User-Agent':'Mozilla/5.0 ... Chrome/120.0 Safari/537.36'}}`，**绝不写 Referer/Origin**。宿主拿到显式 header 就不再注入默认 Referer。
- 教训：①签名直链（dy_q/pm 等鉴权参数）天然拒绝 Referer，play 一定要显式返回不含 Referer 的 header，不能留空让宿主注入；②验证方式：用 play 返回的 header 请求直链应 206，强行加宿主 Referer 应 403，两者对比确认；③这类问题本地脚本侧永远可播（裸请求通），只有宿主播放器带 header 才暴露——必须站在播放器视角测。
- 验证：probe 5/5（header 无 Referer、flag 保留、用 play header 请求 206、带宿主 Referer 403、stdout 零污染）+ 仓库 12/12 + node --check。commit（v1.1.8）。

## #51 网盘 play「获取不到播放地址」：SDK 返回结构多形态 + 兜底必须 parse:0（热剧搜索/肥猫追剧 v1.0.1）
- 场景：网盘搜索源 detail 成功后宿主直接显示「获取不到播放地址」，日志里没有 play 执行痕迹。
- 根因：`OmniBox.getDriveVideoPlayInfo` 返回的直链字段形态不固定——文档写 `url:string`，实际宿主可能给 `url:string` / `url:{name,url}` / `url:[{name,url}]` / `urls:[...]` 四种；旧脚本只兼容了 `url` 数组和 string 两种，其余形态落到 `urls=[]` → `throw '未获取到播放地址'` → 宿主报错。此外 SDK 返回的 `header`（夸克/UC 签名直链依赖其 ua/cookie）没透传，只写死 `{'User-Agent':UA}`。
- 修法：play 统一用 `pushOne(u)` 兼容 string/object/数组，依次处理 `info.url` 与 `info.urls`；`header = {...info.header, 'User-Agent':UA}` 透传；**拿不到直链时不再 throw，兜底 `parse:0` 返回网盘分享页** `{urls:[{name:'打开网盘',url:shareURL}],parse:0}`；SDK 抛错也走同一兜底（catch 里 b64Decode playId 取回 shareURL）。
- 教训：①「获取不到播放地址」多半是 play 返回 `urls:[]` + `parse:1`，Parse 失败对多数宿主无效——兜底一律 `parse:0` + 一个可点开的 URL（哪怕只是分享页），绝不让宿主弹错；②宿主可选 SDK 的出参结构要以「实际可能形态」为准做防御式兼容，不能只照文档单一类型写；③SDK 给的 header 必须透传，签名直链常依赖它；④无真实网络/无本地 SDK 时，用 vm mock 注入不同出参形态（string/单对象/数组/urls/空/抛错）逐个验证 play 返回。
- 验证：两脚本各 11 项 mock（4 种结构 + header 透传 + 空结果兜底 + 抛错兜底 + 空参数 + stdout）共 22/22 + 旧单测 24/24 + 仓库 12/12 + node --check。commit（v1.0.1）。

## #52 网盘搜索站「封面空 + 播不了」：源站本就不给封面、分享链接被封禁（热剧搜索 v1.0.2）
- 场景：用户报「热剧搜索 详情页封面不显示 视频加载不出来」，日志只有 `方法 detail 执行成功`，看不到任何异常。
- 实测定性（先分清「脚本 bug」和「源数据缺失」，别急着改代码）：
  1. **封面**：站点详情接口 `/d/{id}.html` 内联 `var item = {...}` 里 `vod_pic` 和 `vod_content` **恒为空字符串**；页面上的 `<img src="/uploads/image/...jpg">` 是站点自己的广告横幅，不是剧集封面。搜索页内联 `list[]` 同样没有封面字段。→ 源站不提供封面，不是脚本没解析。
  2. **播放**：用户那条 `https://pan.quark.cn/s/f9e50894f28a` 实测夸克 `sharepage/token` 返回 `{"code":41031,"message":"分享者用户封禁链接查看受限"}` → 展开不出任何文件。同批测 3 条分享有 2 条被封禁。封禁是分享者账号层面，脚本侧无解。
- 修法（在「源数据缺失」前提下能做的增量兜底）：
  1. **封面从热榜反查**：唯一带图的是 `/api/tool/ranking?channel=` 的 `src` 字段。构建 `title → src` 映射（5 频道并发 `Promise.allSettled`，30 分钟内存缓存），`matchCover(title)` 先精确匹配、再剥掉 `（xx集）`/`&` 后缀匹配、最后做双向 `includes` 包含匹配。detail / category / search 三处对 `vod_pic` 非 http 的项统一回填。**只能覆盖热榜收录的剧，未收录的仍然空**——这点要在交付说明里讲清楚，别让用户以为全都能有图。
  2. **失效链接自动换源**：`shareToVod` 展开失败时调 `findUsableShare(title, excludeUrl)`——用标题（剥掉集数后缀）走全网搜 SSE，取前 8 条逐个试 `getDriveFileList`，第一条能展开出视频的拿去替换，并把原链接记进 `meta.altFrom`。实测封禁的 `f9e50894f28a` 能自动换成可用的 `0153f3c593a6`（2 个视频文件）。
  3. **失效状态必须显性化**：`vod_remarks` 从 `XX网盘 | 1个文件` 改成 `XX网盘 | 链接已失效或受限`，用户在列表/详情页就能看到，不用猜。
  4. 展开失败日志要带**具体原因**（`code 41031 分享者用户封禁链接查看受限` / `根目录无视频文件(链接可能已失效/封禁/需提取码)`），不能只打一句「目录展开失败」。
- 教训：①用户说「某字段不显示」时，第一步是**直接 curl 源站接口确认这个字段源站到底给不给**，给了才是解析 bug，不给就只能找替代数据源或兜底；②视频播不了先验分享链接本身是否有效（夸克 `sharepage/token` 的 code），别一上来怀疑 header/UA/parse；③兜底逻辑要能在同一部剧的其它分享里自动找替代，这比返回一个必然失败的占位集有用得多；④测试时 `require('axios')` 在 `/tmp` 下解析不到——要么把测试脚本放仓库目录跑，要么写绝对路径 `/workspace/OmniBox-Spider/node_modules/axios`。
- 验证：真实网络 8/8（home 30条全有封面、封禁链接不崩且有诊断日志、热榜词条 detail 正常、search 江湖 10 条）+ 替代分享兜底实测换源成功 + play mock 22/22 + 仓库 12/12 + `node --check`。commit（v1.0.2）。

## #53 同程序多实例站点：合并为一个源 + 自动轮换，比开两个脚本更划算（网盘搜索 v1.1.0）
- 场景：用户给了 `rejusou.com`（热剧搜索）和 `mao.souldebug.com`（肥猫追剧），问「内容一致的话能不能合在一起，站点轮换可行？」。
- **先判定「是否同一套程序」**，别凭长相猜：
  - 抓同一路径对比 HTML 结构（`/views/index/news/`、`const list = JSON.parse('...')` 内联写法、`app.localResultCount` 变量名全一致）；
  - 抓同一接口对比数据：两站 `/api/tool/ranking?channel=短剧` 各 16 条，**交集 13**；`channel=电影` 交集 15；**`src` 封面 URL 完全相同**。→ 同一套系统两个实例，各有少量独有数据，合并后互补（不是重复，值得合）。
  - 若两站数据 100% 相同，合并只剩「高可用」价值；有交集但不相同才是「互补 + 高可用」双收益。
- 合并实现（单文件双站点，实测最省事的形态）：
  1. `SITES = process.env.XXX_SITES.split(';')` 多站点数组，**保留环境变量覆盖能力**（用户可只填自己可用的一两个）。
  2. `preferred` 游标 + `orderSites()` 返回「上次成功的站点排最前」的轮换序列，`markPreferred(base)` 在成功时记录。→ 天然记住可用站点，坏站点只会在每次请求时多试一次。
  3. **两类请求分开处理**：
     - 「取一份就够」（详情页）：`for (const base of orderSites())` 依次试，命中即返回。
     - 「要尽量全」（热榜、本地搜索、全网搜 SSE）：`Promise.allSettled(SITES.map(...))` 并发全打，结果**按业务主键去重合并**（搜索按网盘 url、热榜按标题）。
  4. 合并日志要能看出各站贡献：`热榜聚合 2站 短剧32,电视剧32,电影32,综艺32 去重后72条`，单站失败单独 `warn 热榜 动漫@rejusou.com 失败: HTTP 500`。不要只打一句「热榜失败」，否则分不清是单站还是全站。
  5. 容错底线：`if (!okSites) throw` —— 至少要有一站成功才算成功，否则明确报错而不是返回空装正常。
- 收益实测（同一份代码）：热榜每频道 16 → **32 条**，去重后 **72 条**；搜索「江湖」10 → **12 条**（独有数据补进来）；`home` 上屏仍是 30 条不变。故障演练（axios 拦截让 rejusou.com 全部 ENOTFOUND）：home 仍 30 条、search 10 条、detail/play 全正常，只多 8 条 warn。
- 教训：①同程序多站点**先合并再谈轮换**——合并是主语，轮换是合并顺带得到的属性；②轮换不能只做「失败重试」，要做「成功记忆」，否则每次都从坏站点开始试、白白多一轮超时；③多站并发聚合必须按业务主键去重，否则同一部剧在不同站有不同 id 会重复上屏；④改名/删除旧脚本要用 `git mv` + `git rm`，保留 rename 检测（本次 69% similarity），历史可追。
- 验证：合并 9/9（热榜聚合30条/6类下拉/搜索12条url无重复/detail/play/零stdout）+ 轮换 7/7（单站故障仍全功能可用）+ play 兼容 11/11 + 替代换源实测 + 仓库 12/12 + `node --check`。commit b70d82f（推送走 `js.fizz.de5.net`，主隧道仍 DNS 挂）。

## 54. 自建请求签名的站点：先逆向签名函数，再谈接口

bpzhe.com（搜剧AI）这类站把密钥和算法打包进前端 chunk，直接 `curl` 只会 401 `Missing request signature`。硬猜参数毫无意义，正确顺序是：抓 `index.html` 的 modulepreload → 拉所有 hashed chunk → `grep` 头名字符串（如 `x-ai-movie-`）定位签名函数。

- 算法原样照抄，别"优化"：本机 `HMAC-SHA256(KEY, `${method}\n${pathname}${search}\n${timestamp}\n${nonce}`)`，**四个部分用 `\n` 连接**，少写一个换行就 401。十六进制小写。
- nonce 是 16 随机字节 hex（32 字符），timestamp 是 `Date.now()` 字符串，两者都进签名，所以**不能缓存签名头**，每次请求现算。
- 签名覆盖 `path+query` 整体：`?page=2` 和不带 query 是两条不同签名。拼接顺序必须和实际请求 URL 完全一致（包括 query 参数顺序），否则签名对不上——所以构造 URL 只能走一个 `buildPath()`，不要各处手拼。
- 客户端版本头（`x-ai-movie-client-name` / `-version` / `-build-version` / `-protocol-version` / `-site-host`）也照抄。它们不影响签名计算，但服务端会校验，缺失或过期版本会 4xx。
- 调试技巧：先用 Python 三行脚本把签名跑通（`hmac.new(key, msg, sha256).hexdigest()`），确认能 200，再搬到 Node `crypto.createHmac`。两边口径一致后再写业务逻辑，避免"脚本有 bug"和"签名没对"混在一起排查。
- 顺带发现：`/v1/runtime/bootstrap`（拿站点配置/分类树/筛选项）**不需要签名**，可以当探活和结构探测入口；真正业务接口才要签。

## 55. 站点把付费墙做进播放线路里：要能识别并降级，不能假装能播

同一部剧的 `line_options` 可能混着"免费直链"和"等级锁"两类，字段上看得出来：

- 可播：`url` 是 `http(s)://` 真实 CDN 地址，`url_kind` 为 `m3u8`/`api`，`resolved:true`。
- 等级锁：`url_kind === "resolve_ticket"`、`resolve_required:true`、`url` 形如 `resolve://av_xxx`，附带 `minimum_user_level` / `required_level`。拿 `resolve://` 后面那串再去 resolve 只会得到 `400 invalid_public_playback_id`（"播放标识已失效"）或 `403 playback_line_level_required`。
- **不要查一次就下结论**：首集经常整条线路被锁，但换一集、换一条线路就全是免费 m3u8。做法是 `sampleEpisodes()` 按等距抽 5 集（首/中/尾都要覆盖），逐集 resolve 收集可用线路名，凑够 3 条就停。只看第 1 集会把一半能播的剧误判成死链。
- 线路名（`label`）是跨集稳定的 key，`url` 则每集都不同。所以 detail 里生成播放源要用 **label 作线路名**、每集 token 作 playId，play 时按 `label === flag` 命中同一条线路。
- 整部剧确实全锁时，别返回空 `urls`（宿主只会弹"获取不到播放地址"）。返回播放页 `parse:1` 交给宿主嗅探，并 log 一句明确原因（"全为等级锁"），运维一看就懂。

## 56. master m3u8 必须脚本侧展开，裸请求还可能 302

`index.m3u8` 常常不是媒体列表，而是 master：

```
#EXTM3U
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=800000,RESOLUTION=1080x608
3000k/hls/mixed.m3u8
```

- 97 字节的 master，子列表是**相对路径**，要 `new URL(child, masterUrl).href` 解析；子列表域名可能和 master 不同（本次 `svip.xgplay3.com` → `xgplay3.dibgrt.com`），两个域名都试时都 200，但解析必须按相对路径算。
- 部分 CDN 的 master 裸请求返回 **302 且 body 为空**，`curl` 不带 `-L` 拿不到内容。脚本侧用 `OmniBox.request` 时不能假设 200——要容忍 3xx（取不到内容就跳过展开，保留原地址）。
- 展开判据写清楚：内容里有 `#EXTINF` → 已是媒体列表，原样返回；没有 `#EXT-X-STREAM-INF` → 不是 master，原样返回；否则取第一个非 `#` 行递归。`depth < 3` 兜底，防环。
- **展开要限量**：一次返回 20+ 条备选线路时，逐条展开就是 20+ 次网络往返，play 直接超时。只展开前 3 条（主线路 + 2 备选）就够，其余保持原地址。
- 宿主不跟随子列表是常态（TVBox/UZ 类端尤其），所以这步放在脚本侧做，比在播放器端祈祷可靠。

## 57. DASH 站点适配：宿主只取 urls[0]，HLS 必须排第一

- 现象：B站 4K 剧（洛雪 `洛雪4K·bilibili` / `蓝光·bilibili`）在所有端「视频加载不出来」，但脚本本身解析成功。
- 定性：官方解析只给 `format=dash`（`.mpd`）。TVBox/UZ/CatVod/MPV **绝大多数不支持 DASH 清单**，且**只用 `urls[0]`**——把 `.mpd` 放第一位 = 直接失败。不要指望播放器自己挑第二条。
- 所以 DASH 命中后要 `resultUrls.unshift(HLS)`，把 `.mpd` 降为次选：支持 DASH 的端手动选仍能 4K，不支持的端首条就能播。
- 别指望 DASH 有 HLS 变体：4KCache 目录下 `/index.m3u8`、`/master.m3u8`、`/playlist.m3u8`、`/bz/hls/`、`/bz/4k/` 实测全 404。只能另找源。
- 备选来源按可靠性排序：①同剧其它官方解析线路（换 `routeId` 再解析）；②跨源直链兜底（按剧名搜给 m3u8 的采集源）；③`OmniBox.sniffVideo`。**嗅探在 TVBox/MP 端常恒返回 null，不能当主兜底**（本仓 v2.2.3 就是栽在这）。
- 同剧线路也未必给 HLS：凡人修仙传/凸变英雄X/罗小黑战记 的 `789`、`麒麟` 对 B站 返回 `format=native`（付费墙）→ 必须真的落到跨源兜底那一级，只写一级降级不够。

## 58. 一次性媒体 URL：脚本读过就废，只能透传

- `img.ruyijx.com/m3u8/<id>.m3u8?<token>` 这类地址是**一次性**的：同一 URL 第 1 次 200/30735B（231 个 `#EXTINF`），**第 2 次直接 404/146B**。
- 任何「预检/展开/取文本校验」都会把 token 消耗掉，玩家再打开必失败——而日志里会显示脚本侧明明拿到了可播列表，极难排查。
- 结论：`expandMasterM3u8()` 之类必须在调用前判断 `isOneShotMediaUrl(url)`（按域名白名单），命中就原样透传给播放器，让播放器消费那唯一一次。
- 反向坑：这类域名**对 Referer 完全不敏感**（裸 UA / 站点 Referer / 自身域名 Referer / 带 Origin 全 200），所以「换 header 能解决」的直觉是错的，问题在请求次数不在 header。

## 59. 第三方解析线路的 format=native 是付费墙，不是格式

- `/api/json-parse.php` 返回 `{format:"native", url:...}` 时，地址实测 302 → 402 Payment required / DEPLOYMENT_DISABLED。当直链交给播放器只会报错。
- 必须在解析层就 `continue` 跳过（不能靠 URL 域名过滤，域名会变；先按 `format==="native"` 判，再按已知死链域名兜底）。
- 同一部剧不同线路的 format 不一样：`洛雪4K` 给 dash、`789`/`麒麟` 给 native、同剧换成采集站原始线路可能反而给 HLS。**逐条试，别假设一条通了全都通。**

## 60. 慢网关要给 5xx 重试，否则一轮波动丢掉整条详情

- 站点 `/api/proxy.php?action=search` 单次实测 **13~14 秒**，网关常 502/504。一次失败就让 `detailFromRank` 的 `proxySearch` 抛错 → 详情线路数归零 → 用户看到「加载不出来」，但重试又能好。
- 修法：`fetchJson` 对 **5xx 与网络异常**重试 1 次（间隔 600ms）。只重试 5xx，不要重试 4xx（4xx 是语义错误，重试纯浪费配额）。
- 验证时要专门跑一轮「第一次就 502 的剧」确认仍能出线路，否则换个时间点复现不了会误判成没修好。

## 62. 多 IP 串行重试会打穿宿主 play 预算：双通道要并发竞速，不能串行回退

短剧聚合.js 牛牛源在宿主报「获取播放链接失败: 线路 [牛牛短剧] 剧集 [1] 接口未返回可用播放链接」，本地全链路 8/8 正常。

根因不是接口失效，而是耗时：
- `csjPostNative` 逐个 IP 各 `setTimeout(12000)`，硬编码 8 个 IPv4 → 最坏 96 秒才轮到 `OmniBox.request` 回退；宿主 play 早已判超时，于是返回空 urls。
- 「原生优先、失败再回退 SDK」这种串行结构，在**本地能通、宿主被沙箱阻断**时最致命：本地一次就过、测不出来，宿主每路都等满超时。

两条改法缺一不可：
1. **单通道内部要有硬预算**：`PER_IP = 2500ms`、`DEADLINE = 6000ms`，`tryIp` 每次进入先判 `Date.now() - started > DEADLINE` 直接返回 `status:0`，让上层换通道，而不是继续死等。
2. **通道之间并发竞速**：`pending=2` 计数，任一通道拿到 `200 + data` 立即 resolve，只有两路都失败才用最后一个结果。最坏耗时 = 快的那个，不叠加。

```js
const csjPost = (path, body, headers) => new Promise(resolve => {
  let pending = 2, done = false, last = { status: 0, data: '' };
  const settle = res => {
    pending--;
    if (done) return;
    if (res && res.status === 200 && res.data) { done = true; return resolve(res); }
    if (res) last = res;
    if (pending === 0) { done = true; resolve(last); }
  };
  csjPostNative(path, body, headers).then(settle, e => settle({ status: 0, data: '' }));
  csjPostSdk(path, body, headers).then(settle, e => settle({ status: 0, data: '' }));
});
```

**验证手段**：本地真实网络永远测不出这个 bug，必须 mock 出「原生 socket 不可用」两种宿主：
- 阻断：`Object.assign(Object.create(realHttps), { request() { const r = new EventEmitter(); r.write=r.end=r.setTimeout=r.destroy=()=>{}; setImmediate(() => r.emit('error', new Error('EPERM'))); return r; } })`
- 挂起：同上但**永不 emit**（更狠，专门验证 deadline 分支）

两种都应在几百毫秒内返回可用直链。修完实测 388ms / 378ms。

## 63. 并发补封面会撞并发登录：登录要单飞（single-flight）

补封面是 6 路并发，每路都 `await csjLogin()`，于是同时发出多个 login 请求，服务端拒掉一部分，日志出现一堆「CSJ 登录失败 HTTP 0」，随后 `csjEpisode` 的 `retried` 兜一次，耗时翻倍。

登录必须串行复用同一个 in-flight Promise：

```js
const csjLogin = function(force) {
  if (!force && CSJ.accessToken && Date.now() - CSJ.accessAt < CSJ.ttl) return Promise.resolve(CSJ.accessToken);
  if (CSJ.loginPending) return CSJ.loginPending;
  const p = csjLoginOnce().then(t => { CSJ.loginPending = null; return t; },
                               e => { CSJ.loginPending = null; throw e; });
  CSJ.loginPending = p;
  return p;
};
```

注意 `csjLoginOnce` 里失败要**就地重试一次**（通道抖动常表现为 `status 0`），否则一次抖动会连带整批补封面失败。

## 64. 排查「宿主不行本地行」的固定三板斧

1. 先跑真实网络全链路，确认接口/密钥/解析没坏（本例 8/8）。
2. 再 mock 宿主约束：网络阻断、连接挂起、超时预算、缺 `sniffVideo` 等能力。
3. 对比两者耗时。差别落在超时/重试预算上，就去压预算并让通道并发，而不是加更多重试。

## 65. 央视系（cctv.com）站点的固定破解套路

jishi.cctv.com / tv.cctv.com 这类央视站点不要只盯着页面 HTML 抓播放地址，它有一套稳定的三接口组合：

1. **列表/详情页是纯静态 XHTML**，没有服务端分页——`/doc/list/{slug}/index.shtml` 一次返回全部条目（实测军事 528 条、动物 466 条），分页是前端 jQuery `show/hide`，`index_1.shtml` / `index_2.shtml` 一律 302。脚本要自己按固定条数切片成宿主分页。
2. **卡片封面在奇怪属性上**：分类页 `<img data="//p1.img.cctvpic.com/...">` 而 `src=""`；首页 `<img src="//p5.img.cctvpic.com/81/2011/12/31/C29742/img.gif" lazy="//p1.img.cctvpic.com/...">`，`src` 是占位 gif，真图在 `lazy`。取值顺序应为 `lazy → data-original → data → src → id`，并过滤 `/img.gif$`。
3. **分集不要从详情页 HTML 抓**。`https://api.cntv.cn/NewVideo/getVideoListByAlbumIdNew?id=<VIDA id>&serviceId=tvcctv&n=100&p=N` 直接返回 `{data:{total,last_part,list:[{id,title,guid,image,length,brief}]}}`，其中 **`guid` 就是播放接口要的 pid**。`n` 是每页条数、`p` 是页码，`total` 是总数。
4. **播放**：`https://vdn.apps.cntv.cn/api/getHttpVideoInfo.do?pid=<32位hex guid>&client=flash&im=0&tsp=1&vn=2051` → `{ack:"yes",title,hls_url,manifest,video}`。`ack:"no"` + `tip_msg:"该视频不存在"` 说明 pid 用错了（最常见是把 `VIDAxxx` / `VIDExxx` 页面 ID 当 pid 传进去）。
5. **VIDA vs VIDE 是两条路径**：
   - `VIDA...` 是专辑（多集）→ 走 album 接口拿全部 guid。
   - `VIDE...` 是单集 → album 接口返回 `total:0`，必须抓详情页内联的 `var guid = "<32hex>"`（2023+ 新页面都有这一行；早期页面可能没有，但 `og:title` / `<meta name=description>` 都在）。
6. **专辑名别用分集标题**：`eps[0].title` 常是「总宣传片」或「第1集 副标题」。用专辑页 `<meta property="og:title">` 最干净；退路是 `<title>` 去掉 `_CCTV节目官网-纪录片_央视网(cctv.com)` 后缀，并过滤 `CCTV.com - ERROR` 这类错误页标题。
7. **HLS 是根相对路径**：`hls_url` 是 `https://<cdn>/asp/hls/main/<code>/3/default/<guid>/main.m3u8?maxbr=2048`，master 里只有一档 `BANDWIDTH=460800 RESOLUTION=480x270`，子列表写的是 `/asp/hls/450/<code>/3/default/<guid>/450.m3u8`（**以 / 开头**）。宿主/播放器直接跟随常 404/502，脚本必须自己拼 host 前缀。**但 `hls_url` 的 master 是残的**——真正完整的码率阶梯在 `manifest.hls_h5e_url` / `hls_enc_url` / `hls_enc2_url` 的 master 里，见 #67。
8. **搜索用 `ifsearch.php` 而不是 `search.php`**：`https://search.cctv.com/ifsearch.php?page=N&qtext=<urlenc>&sort=relevance&pageSize=20&type=video` 返回干净 JSON（`{total,totalpage,list:[{id,title,all_title,channel,urllink,imglink,durations,TV,playtime,uploadtime}]}`，实测「故宫」total 15108 / totalpage 50）。`search.php` 的 HTML 只渲染 2 条聚合卡片（`playlistArray` 那套），换 `page` / `sort` / `type` 都是同一份字节，**不能用来做搜索**。`ajax_search.php` 直接 403。`ifsearch.php` 需要带 `Referer: https://search.cctv.com/`。
9. 已下线分类会 **302 到 `https://www.cntv.cn/error.html`**（实测 `lx/people` 人物），建源时应逐个探活后剔除，不要留在 CATS 里让用户点到空列表。

## 66. 标题字段里夹带 HTML 时，正则要逐属性解析而不是整段匹配

首页卡片 `alt` / `title` 属性里会塞富文本引流文案：

```html
<img src="...img.gif" lazy="//p1...jpg" alt="<font color=020f2c>伪虎鲸与宽吻海豚的一年一度相会</font><br><a href=...>>>>>推荐纪录片《蓝色星球》</a>">
```

用 `/<img([^>]*)>/` 会在属性内的 `>` 处提前截断，拿到的 attrs 是残缺的。稳妥做法是对 img 标签体跑一遍 `/([A-Za-z_:][-A-Za-z0-9_:.]*)="([^"]*)"/g` 收集成对象，再按键取值；标题优先取紧随其后的 `.text` 区块锚文本，最后才回退 `alt`/`title`，并用 `/[>》]{2,}[\s\S]*$/` 截掉「>>>>推荐…」尾巴。

## 67. 别信播放接口的 `hls_url`——码率阶梯藏在 `manifest.hls_h5e_url` / `hls_enc_url` 里

央视 `getHttpVideoInfo.do` 返回 6 个 m3u8 入口，**同一个 guid、不同 master，声明的档位数量不同**：

| 字段 | master 声明的档位 |
|---|---|
| `hls_url` | 只有 1 档：`BANDWIDTH=460800 RESOLUTION=480x270` → `450.m3u8` |
| `manifest.hls_h5e_url` | **4 档**：450(480x270) / 850(640x360) / 1200(1280x720) / 2000(1280x720 或 1920x1080) |
| `manifest.hls_enc_url` | 同 h5e，4 档 |
| `manifest.hls_enc2_url` | 同 h5e，4 档 |
| `manifest.hls_audio_url` / `audio_mp3` | 纯音频，不能当视频源 |

只解析 `hls_url` 会得出「这个站最高只有 360P」的错误结论（我第一版就这么误判了）。正确做法：把这 4 个 master 全部当候选，各拉一次取 `#EXT-X-STREAM-INF` 列表，**挑档位最多的那个**再按 `BANDWIDTH` 降序输出。

**同一档位号在不同片源上含义不同**：`/asp/h5e/hls/2000/<code>/3/default/<guid>/2000.m3u8` 对老片（2014 年《兰州牛肉面》）是 1920x1080，对新片（2026 年《董必武在华北》）是 1280x720。所以**线路名要按 master 里声明的 `RESOLUTION` 标注，不要按 URL 里的档位号猜**。同理 `/asp/hls/2000/...`（走 `hls_url` 那套 `/asp/hls/` 前缀）实测是 `450` 的同内容副本（886984 字节完全一致），不能拿来当高清——**必须按前缀区分**：`/asp/hls/` 是残阶梯，`/asp/h5e/hls/`、`/asp/enc/hls/`、`/asp/enc2/hls/` 才是完整阶梯。

**验证真实分辨率不能看 `RESOLUTION` 声明**（服务端会写错），要解 TS 里 H.264 SPS：找 `00 00 01 67`（NAL type 7）→ RBSP 去防竞争字节 `00 00 03` → 按 Exp-Golomb 读 `profile_idc / level_idc / seq_parameter_set_id / [high profile 段] / log2_max_frame_num / pic_order_cnt / max_num_ref_frames / gaps_in_frame_num / pic_width_in_mbs_minus1 / pic_height_in_map_units_minus1 / frame_mbs_only_flag / [direct_8x8] / frame_cropping_flag + 4 个 offset`，`width = (w_mbs+1)*16 - (crop_l+crop_r)*2`、`height = (h_map+1)*16*(2-frame_mbs_only) - (crop_t+crop_b)*2*(2-frame_mbs_only)`。实测 `/asp/h5e/hls/2000/...` 的 SPS 是 `1920x1084`（crop 4 行 → 显示 1080），声明 `RESOLUTION=1920x1080` 是对的；而 `/asp/hls/2000/...` 的 SPS 是 `480x271`，坐实了它是 450 的副本。

**音频可能不连续**：1080P 档前几个分片有 `pid 256(video) + 257(audio)`，中后段分片只剩 `pid 256`（音频轨在该分片缺席）。这是源站打包问题，不是脚本能修的，但能解释「某些位置没声音」的反馈。

## 68. 红果取址「注册新设备覆盖内置设备」方向反了——新设备全空体，内置设备才稳定

2026-12-02 修 `短剧/红果短剧.js` v2.4.5 播放空体，对照用户提供的 hongguo-web 项目后定位，**推翻了旧版注释里「服务端按注册设备放行、每台设备只给一次模型」的假设**：

- 脚本 `videoModelOnce()` 每次冷启动都 `registerPlaybackDevice(false)`，再让 `getDevice()` 用注册得到的 device_id/install_id 覆盖内置 `DEFAULT_DEVICE`；空体时 `videoModel()` 还会 `resetPlaybackDevice()` + `registerPlaybackDevice(true)` 换新设备重试。
- **实测（`vm` 加载真实脚本 + axios 直发签名请求）**：
  - 新注册设备（device_id=85078952926619 / iid=85078952930715，注册接口 200 成功、cookie 正常）：`multi_video_model` POST、`video_tab` GET、**换 5 个集群**全部 `HTTP 200 len=0`。
  - 内置 `DEFAULT_DEVICE`（device_id=1624456208323876 / iid=1624456208327972 / cdid=91d56f7e-…）：5 个真实分集 vid 各连续 3 次全部 `code=0`、len 22~25KB、`video_list=5`，**无「同一设备第二次空体」现象**。
  - 与集群域名无关（FIXED 设备在新旧 host 都拿到 model，NEW 设备全 0）。

**修法（v2.4.6）**：新增 `HG_REGISTER_DEVICE` 开关，默认 0；`getDevice()` 默认优先内置 `DEFAULT_DEVICE`（注册设备仅在显式开关打开时才启用）；`videoModelOnce()` 默认不再主动注册；`videoModel()` 空体时不再换注册设备重试，只打一条提示日志。验证 3 个 vid 全部 `<700ms` 命中 `video_list=5`，`REGISTERED_DEVICE` 末态为 null（确认没触发注册）。

**通用教训**：当上游同时提供「内置固定身份」和「动态注册身份」两条取址链路时，**先用实测矩阵判定哪条能拿到数据，再决定默认链**；不要仅凭上游 SDK/他人项目的注释（「一次性设备」「每台只给一次」）就把动态注册设为默认——上游版本、风控策略、账号体系都可能已经变化，注释会过期。空体排查三板斧：①固定设备 vs 注册设备 × 多 vid × 多请求方法做矩阵；②逐次连续请求同一设备看是否真的「第二次空体」；③换 host/集群确认与域名无关后再动签名/UA。

## #69 洛雪.js 宿主「视频加载不出来」：302 不跟随 + sniff 裸 DASH 流 + 搜索双重编码（2026-12-03）

用户日志三个失败点，本地 mock 全测不出（本地 URL 直返 200、sniff=null），必须针对宿主差异造探针：

1. **采集站 m3u8 是 302 跳转**：`jimaoys96.com/public/playback/<hash>/smart.m3u8` 实测 `HTTP/2 302 → Location: https://vodcnd11.ky32e.com/.../index.m3u8`。脚本 `nodeRequest`/`fetchMasterText` 只认 statusCode===200，302 时返回 null → 把裸 302 地址交播放器，播放器不跟随 → 加载失败。
   **修法**：`nodeRequest(url, options, headers, redirectCount=0)` 加 `options.maxRedirect`，handle 里遇 3xx+Location 就 `res.resume()` + `new URL(loc, u.href).href` 递归（有界，防环）；`fetchMasterText` 开 `maxRedirect:5` 并返回 `{body, finalUrl}`；`expandMasterM3u8` 收到媒体列表时返回 `finalUrl`（真实 CDN），假 master 子列表也基于 `finalUrl` 而非旧 URL 拼相对路径（302 到新域名时子列表路径必须跟新域名）。

2. **宿主 `OmniBox.sniffVideo` 把 bilibili upos 裸 DASH 分片流当兼容备选**：返回 `https://upos-sz-mirrorcosov.bilivideo.com/upgcxcode/.../1022370693?uipk=5&deadline=x`——无媒体后缀、只是单个分片/单路，播放器要么只播几秒要么加载失败。`sniffCompatible` 原来只排除 `.mpd`。
   **修法**：加媒体后缀白名单 `/\.(m3u8|mp4)(\?|$)/i`——非 m3u8/mp4 一律跳过；`.mpd` 也排除（与官方 4K 线路重复）。

3. **搜索词双重编码** `wd=%25E9...`（`%E9` 的 `%` 被二次编成 `%25`）：某些宿主入口传入的关键词已 `encodeURIComponent` 过一次，`proxyUrl` 再编一次 → 站点收到双重编码串 → 搜索 0 条 → 跨源兜底失效。
   **修法**：`proxySearch` 入口检测 `/%[0-9A-Fa-f]{2}/` 就先 `decodeURIComponent` 一次归一化（try/catch 防裸 `%` 非法编码）。

**通用教训**：①采集/解析站返回的 m3u8 不能假设是直链，先用 `curl -sI` 看是否 302；脚本侧要么跟随到 finalUrl 再交播放器，要么确认播放器会跟随，否则「脚本侧读取失败→返回原地址」这个兜底分支本身就是坑。②sniff 结果必须按媒体后缀/Content-Type 白名单过滤，不能只看 `^https?://` —— 裸 DASH/HLS 分片流的 URL 往往没有扩展名。③凡是关键词经过多层的入口（宿主→脚本→采集站），入口处做一次「已是编码串就先解码」的归一化，避免 `%25` 二次编码。

## #70 洛雪4K 线路「能播但分辨率低」：指定线路失败不回退 + DASH 被 HLS 兜底挤掉首位（2026-12-03）

用户主动点了「洛雪4K·bilibili」但拿到低清 upos 流。两个根因：
1. **指定线路失败不回退**：`tryOfficial` 里 `routeId=meta.r` 指定单线路，洛雪4K 本身接口超时/降级（「解析接口返回失败」）时直接 return null → 跌到嗅探低清流。实际蓝光(routeId=muh2fkp2)能拿到 4K DASH .mpd。修法：指定路由失败后（meta.r 有值时）再调一次不带 routeId 的 parseOfficial 全线路扫描，命中蓝光等可用路由。
2. **DASH 被 HLS 兜底挤掉首位**：v2.3.0 起 DASH 分支把 HLS 兜底 `resultUrls.unshift()` 排第一（兼容不支持 DASH 的宿主），但用户明确选了官方线路就是要 4K，低清 m3u8 被排到 urls[0] 反而「能播但分辨率低」。修法：`userPickedRoute = !!meta.r` 时 HLS 兜底 `push`（排次选）保留 DASH 排第一；meta.r 无值（隐式升级）时维持旧 unshift 行为。

**通用教训**：当「用户主动选择某条线路」和「脚本隐式升级到官方解析」是同一段代码时，必须区分 meta.r 是否存在来决定兜底优先级。用户明确选了 4K 路由就该把 4K DASH 排首位（哪怕宿主可能不支持），低清兜底只做备选；隐式场景才考虑兼容性优先。

## 71. 别用 Range 预检 mpd 分片判活死——会误杀好用的 4K（洛雪.js v2.3.4）

**症状**：官方解析命中 `format=dash`（4K mpd）却「分辨率太低」，最终播的是低清流；想当然以为 mpd 签名过期/分片下线，于是加了个「Range 探测首个分片、403 判死、降级 HLS 兜底」的校验，结果**把能播的 4K mpd 反而降级丢了**。

**根因**：B站 upos 分片的可达性与 Range 请求方式无关，但与**请求频率**强相关。实测同一分片对照实验（`/tmp/mpd_ab_test.js`）：
- 裸 GET（无 Range）→ 200 / 3098B
- `Range: bytes=0-1` → **206 / 2B**（完全健康！）
- `Range: bytes=0-0` → 206 / 1B
- 带 Referer/Origin → 同样 200/206

即 Range 本身**不是** 403 触发器。但把同一分片连续快速打 4 次（3 次 Range + 1 次 GET）会被 upos 限流成 403/275B。诊断日志里「mpd 校验失败（分片 HTTP 403）」正是这种瞬时限流的假阴性——脚本据此把已拿到的 `蓝光 ...mpd`（4K）降级成 `jlm3u8(HLS)` 跨源低清，用户看到的就是「分辨率太低」。

**用户报的 403 另有其因**：ExoPlayer 报 `ERROR_CODE_IO_BAD_HTTP_STATUS: 403`、地址是 `upos-...-1-100001.m4s`（100001=极低码率），这是**嗅探漏出的裸 .m4s 低清分片**，不是 4K mpd 的分片（4K 是 `-1-30080`）。所以正确修法是①嗅探白名单拦掉裸 .m4s，②解析 POST 瞬时失败重试保住 4K 命中，而不是去预检 mpd。

**教训**：
1. **判活死要区分「结构性死」与「瞬时限流」**：签名过期/域名 ENODATA/资源 404 是结构性死，可以据此降级；但 403/5xx 只连打一次的结果很可能是限流假阴性，不能一锤定音。要判就多点采样+退避，否则宁可命中即信、让播放器自己拉分片。
2. **加"校验/预检"前先做对照实验确认探测手段本身无副作用**：Range、HEAD、二次 GET 都可能触发目标限流或消耗一次性 token（img.ruyijx.com 就是读一次即 404）。探测器把目标打死 = 校验器比 bug 更坑。
3. **DASH 命中即信**：官方解析给了 mpd 就排首位交给播放器，HLS 兜底排次位。别自作聪明在脚本侧替播放器"验证"分片。

## #72 红果短剧取址 200/0B 空体：签名信封字段随 App 版本漂移，要跟上游最新提交逐字段对齐（2026-12-03）

**现象**：红果短剧.js v2.4.6 的 detail 正常（video_detail 拿得到全分集），但 play 取址（multi_video_model POST / video_tab GET）全部 HTTP 200 + 0 字节空体，用户报「接口好像又更新了」。

**定位过程**：
- 用户提供两个参考项目并要求「在线看、不要 clone」：`Sxuan-Coder/open-apex-drama`（播放器 UI 为主，关联弱）、`N3urda/hongguoTV`（最近一周核心全是播放 model 空体修复，Determine 更对口）。
- 用 GitHub API 拉 commits 列表 + `web_fetch` 拉 `.patch` 全文，定位 `hongguoTV` commit `b993185`（fix(playback): restore fresh anonymous sessions for 0.16.30）里 SIGNER 两字段变更，与 `Signer.kt` / `V5Constants.kt` diff 一一对应。
- **A/B 硬实验**（`/tmp/hg_sig_ab.js`）：同一内置设备、同一 payload、同一时刻，只切换两个签名字段发请求：
  - 旧（脚本当时）：`flags=4480000000000000` + `field21=312` → player 200/0B、video_tab 200/0B（全空体）
  - 新（对齐 0.16.30）：`flags=Buffer.alloc(8)` 全零 + `field21=369` → player 200/24620、video_tab 200/22755（都含 video_list）
  - 铁证：改两字段即可，UA/version_code/设备/注册流程全都不用动。

**根因**：脚本头注释历史就是跟着 hongguoTV 演进的——11-25 从「field21=377 + flags 全零」切成「312 + 4480…」适配 7.4.5.32；12 月初上游 App 升到 7.4.7.32，两字段又变回「369 + 全零」。签名不是一次性逆向，是**随 App 版本持续漂移**的协议字段。

**修法**（最小改动）：`v5Medusa()` 里 `const flags = Buffer.from('4480000000000000','hex')` → `Buffer.alloc(8)`，`[21, 312]` → `[21, 369]`；@version 2.4.6→2.4.7；注释保留 A/B 证据。

**通用教训**：
1. **逆向签名源要订阅上游 repo 的 commits，而不是只抄一次**：红果/番茄系 v5 medusa 的 `field21`、`flags`、设备信封字段数、counter 都随 App version_code 变；上游每个「空体修复」release 都对应一两个字段。建议把参考 repo 的 commits API 当长期哨兵。
2. **空体（200/0B）先做单变量 A/B，不要先怀疑设备/注册/登录态**：v2.4.6 曾把空体归因于「新注册设备覆盖内置设备」，方向错；真正变量在签名字段。A/B 时固定设备+payload+时刻，只切字段，一次就能锁定。
3. **「在线看不 clone」的实现**：`web_fetch` GitHub `api.github.com/repos/{owner}/{repo}/commits?per_page=N` 拿提交列表 → 挑相关 commit → `web_fetch https://github.com/{repo}/commit/{sha}.patch` 拿完整 diff。这样每次看到的都是最新 HEAD，不受本地副本过期影响。

## #73 TAOLUSM/GCAV 同源站：详情页双 CDN 线路靠 Cookie 切换，只取默认页 = 被锁单线被墙（2026-12-04）

**现象**：用户报「TAOLUSM.js 修复这个脚本」，无日志。vm 加载真实脚本跑五方法全通，play 直链实测 206 可播，看似无故障——但 detail 只返回一条 `tl.skylines.pro`（CloudFront）预览片。

**定位**：TAOLUSM 与 GCAV 同源架构（Vue 指令 + `const source` + `/v/{id}/manifest`），GCAV 已修到 1.3.2 而 TAOLUSM 停在 1.1.2。对照发现 GCAV 的 detail 有「双 CDN 线路」逻辑而 TAOLUSM 没有。实测 TAOLUSM 详情页确有：
```html
<button data-cdn="cloudfront">线路1</button>
<button data-cdn="bunny">线路2</button>
<!-- JS: document.cookie = 'video_cdn_preference=' + encodeURIComponent(button.dataset.cdn) -->
```
带 `Cookie: video_cdn_preference=bunny` 重取详情，`const source` 从 CloudFront 无签名直链变成 `https://tl-b.skylines.pro/preview_mp4/{id}.mp4?token=HS256-...&expires=...`（Bunny 签名直链）。两条都实测 206 可播。用户侧 CloudFront 常被墙 → 只给单条就是「加载不出来」。

**修法**：参照 GCAV 1.3.2，给 detail 加 `parseCdnLines(html)` 解析 `[data-cdn]` 按钮（无按钮回退默认两条），`mapLimit(lines,3,...)` 按线路取源：cloudfront 复用默认页 html，其它线路带 `video_cdn_preference=<code>` Cookie 重取详情；每条线路一个 `vod_play_sources`。@version 1.1.2→1.2.0。

**通用教训**：
1. **同源站点脚本要对齐演进版本**：同一套站点模板往往被多个脚本复用（GCAV/TAOLUSM），一个修了另一个没修时，先 diff 两者的关键函数，比从头逆向快得多。
2. **详情页有 `data-cdn` / 线路按钮时，默认页 source 只是其中一条**：切换线路往往靠 Cookie 或 header 重取同一 URL，不是不同 URL。只解析默认页会把用户锁死在单一 CDN；CDN 被墙/限流时表现为「视频加载不出来」但脚本自测全通。
3. **判「脚本坏了」要先在用户侧网络条件复现**：本地 CloudFront 通不代表用户通，多 CDN 线路是抗封锁的基本盘。

## #74 裸域 301 跳 www 被当正文：requestText 必须显式跟 3xx（枝枝影视，2026-12-04）

**现象**：用户报「枝枝影视主页加载不出来」。实测裸域 `https://zzoc.cc/` 返回 `HTTP/2 301`，`location: https://www.zzoc.cc/`（cloudflare）；`curl -L` 跟随后 www 域 200/23092B，含 36 个 `myui-vodbox-content` 卡片。脚本默认 HOST 是裸域 `https://zzoc.cc`，且 `requestText` 里 `statusCode >= 200 && statusCode < 400` 把 301 提示页当成功正文返回 → `parseCards` 解析 0 条 → home/category/search/detail 全空。

**根因**：宿主 `OmniBox.request` 对 3xx 是否跟随不保证；脚本把 301 归进「成功」区间，既没跟随也没报错，静默拿到一个 `<h1>301 Moved Permanently</h1>` 的提示页继续解析。

**修法**：①默认 HOST 从裸域改成 `https://www.zzoc.cc`（避开 301）；②`requestText(url, options={}, redirectCount=0)` 读 `response.headers.location`（大小写兼容 + `response.data.headers.location`），3xx 且 `redirectCount<5` 时用 `absUrl(rawLocation, url)` 递归重取（referer 设前一站）。@version 1.1.2→1.1.3。

**验证**：vm mock 裸域 301/www 200 → home list=30、category 3xx 跟随日志出现且 list=30；真实网络端到端 15/15（home/category page1+page2/search/detail/play），仓库 12/12。

**通用教训**：
1. **小米CR 类模板站的裸域和 www 域常常不是一回事**：裸域 301 到 www 是常态，采集脚本默认 HOST 一律用带 www 的规范域，别赌宿主 request 会跟随。
2. **`statusCode < 400` 判成功是陷阱**：301/302 会混进「成功」分支，页面体是网关的跳转提示而非业务 HTML，解析静默归零。request 层必须显式处理 3xx（跟随或报错），且日志要记录跳转链。
3. **「主页加载不出来」先 curl -L 看 Location**：一条 `curl -s -D - -o /dev/null https://DOMAIN/` 就能定位，比翻解析正则快得多。

## #75 贪婪 img src 正则命中 onerror 内第二个 src → 封面变 load.gif（枝枝影视，2026-12-04）

**现象**：用户报「主页不显示封面，详情页封面正常」。vm 诊断发现 home 每项 `vod_pic` 全是 `.../template/.../load.gif` 占位图，而详情页走 `og:image` 正常。

**根因**：首页卡片 HTML 是 `<img src="/upload/vod/xxx.webp" onerror="this.src='/template/.../load.gif';this.onerror=null">`。脚本取图正则 `/<img\b[^>]*src=["']([^"']+)["']/i` 里的 `[^>]*` 是贪婪的，它会一直匹配到 `onerror="this.src='.../load.gif'"` 里的第二个 `src=`（因为 `onerror` 值里的 `'` 不是 `>`，`[^>]*` 能跨过去），于是捕获组拿到占位图 `load.gif`，真正的 `src` 反被跳过。详情页用 `og:image`，不经这段正则，所以正常——这正是「列表无图/详情有图」的典型分界。

**修法**：先单独抓 `<img ...>` 整标签，再 `.replace(/\bonerror\s*=\s*(["'])[\s\S]*?\1/gi, "")` 摘掉 onerror，然后用逐属性 `getAttribute(imgTag, "src"|"data-original"|"data-src")` 取真图；`load.gif` 时再回退注释懒加载图。@version 1.1.3→1.1.4。

**验证**：/tmp/zz_pic_check.js 封面专项 30/30 真实 `/upload/vod/` 图、0 个 load.gif；实网端到端 15/15；仓库 12/12；node --check 通过。

**通用教训**：
1. **`/<img\b[^>]*src=/` 是坑**：只要标签里 `onerror/onload/data-*` 的值含 `src=`，贪婪 `[^>]*` 就会越过真 src 命中假 src。取 img 属性一律先截标签、再逐属性解析（或用 DOM），别用一条跨属性正则。
2. **「列表无图但详情有图」先比对两条取图路径**：若详情走 `og:image`、列表走 img 正则，问题几乎必在列表正则，别去查 CDN 或渲染层。
3. **占位图识别要做成回退条件**：`load.gif/loading.gif/blank.gif/noneCoverImg` 一律视为无效候选，命中就继续找下一个来源，不能直接返回。

## #76 采集站域名被 SNI 阻断时从官方发布页找现行线路（每日大赛，2026-12-04）

**现象**：用户贴宿主日志，[mrds] 脚本所有候选域名（www.mrds66.com / mrds.com）`read ECONNRESET`，两轮轮换全挂，home 空。

**诊断**：curl 实测三域名都是 exit 35 —— TCP 连上 CloudFront IP，TLS ClientHello 后 `Recv failure: Connection reset by peer`，即域名 SNI 阻断，站点本身没下线。github 同期 200，排除整体断网。

**关键发现**：脚本注释里留了官方发布页 `ukcyeyqpp.cc`，实测 200/4916B 可达，页面正文列出当前 6 条官方线路（`anyone/car/brain.lmxbpwjh.cc` + `auto/arm/against.nhnjuplk.cc`，均 data-group=primary/backup），canonical 还指向 mrdsk.com（实测同样被阻）。逐一 curl 6 条全部 200/46596B，同为 Mirages 主题、`<meta itemprop="url mainEntityOfPage">` + `/archives/{id}/` + `loadBannerDirect(...)` 封面，与脚本解析逻辑完全兼容。

**修法**：把 6 条可达线路写进 BUILTIN_HOSTS 头部，默认 PRIMARY 改 `anyone.lmxbpwjh.cc`，旧域 mrds66.com/mrds.com 保留池尾兼容（解封可自动恢复）。@version 1.0.3→1.0.4。

**验证**：vm 实网端到端 8/8（home 27 条封面解密 27 张 / category / detail 有播放源 / search），日志确认命中新域名；仓库 12/12；node --check 通过。

**通用教训**：
1. **TLS ClientHello 后 RST（curl exit 35、ECONNRESET）优先判 SNI 阻断**，别当站点下线。`curl -v` 看是「connected」后 reset 还是解析/连接阶段就失败，两者处置完全不同。
2. **被封 domains 的站几乎都有可达的发布页/落地页**（telegram、x.com 主页或专用 .cc 发布页），脚本注释、旧 commit、首页 footer 常留下线索。发布页 HTML 里的 `data-base` / `data-group=primary|backup` 链接就是现行线路清单。
3. **换域名前先验证新域页面结构同构**（主题标志、卡片 meta、封面 JS 参数、详情/播放路由），同构就只需换域名池，解析逻辑一行不用动——最小改动。
4. **旧域不要从池里删干净**，留尾部兼容，网络环境变化后可能自动恢复，也能给用户多一条兜底。

## #77 发布页线路动态变化必须自动发现而非硬编码（每日大赛 v1.0.5）

**现象**：v1.0.4 把发布页给的 6 条线路硬编码进域名池。仅隔几分钟再拉发布页，线路已从 `anyone/car/brain.lmxbpwjh.cc + auto/arm/against.nhnjuplk.cc` 变成 `action/answer/arrange.lmxbpwjh.cc + allow/army/aware.nhnjuplk.cc`——域名池是**动态轮换**的，硬编码必然过期。

**权威发现源（两个，互为兜底）**：
1. 发布页 `https://ukcyeyqpp.cc/`（200）：`<a data-line data-group="primary|backup" data-base="https://...">` 直接给出 6 条现行线路。
2. GitLab README `https://gitlab.com/mrds/mrds/-/raw/main/README.md`（200，带"最新更新时间"）：给中转域名 `mrds104.com`/`mrdst8.com`/`mrdsu4.com`/`d6pz8.hlidwjvm.cc`。⚠️ 中转域名多返回 300B JS 跳转页（`<a id=... href="https://最终站">`+click），必须提取 href 跟随；最终站 `www.yipdnouzw.cc`/`d6pz8.hlidwjvm.cc` 才是 Mirages 同构站。

**修法**（每日大赛.js v1.0.4→1.0.5，备份 /tmp/每日大赛.backup.1.0.4.js）：
- `parsePublishHosts()` 抓 `data-base`；`parseReadmeHosts()` 按 `mrds\d*.com|*.hlidwjvm.cc` 白名单过滤；`extractJumpTarget()` 解 300B 跳转页。
- `discoverHostsOnline()`：先发布页、空则 GitLab README（跟随中转），并入 HOSTS 置顶 + 写缓存 `mrds:hosts:v1`（TTL 30 天）。
- `ensureHostsFresh(force)`：首次读缓存恢复、6h 内不重复联网；`force=true`（全域名不可达）忽略间隔强制重发现。
- `fetchHtml()` 首次拉取前调 `ensureHostsFresh(false)`，全挂时 `ensureHostsFresh(true)` 再重试——所有方法自动覆盖。
- `MRDS_NO_DISCOVER=1` 可关闭（只用内置池）。

**验证**：/tmp/mrds_discover_test.js 10/10（冷启动联网发现 6 条+写缓存+home>0 / 热启动读缓存不重复联网 / 关闭发现仍可用）；仓库 12/12；node --check 通过。

**通用教训**：
1. **站点的"发布页/GitLab/电报频道"给出的线路若观察到两次不同，就是动态池**，采集脚本必须每次启动读缓存+定期联网刷新，绝不能把某次快照硬编码。
2. **发布页优先于 README**：发布页的 `data-base` 是机器可读的现行线路；README 是给人看的、常含中转跳转，作兜底且需解 JS 跳转页。
3. **自动发现结果必须持久化**（SDK 缓存 + 30 天 TTL），否则每次冷启动都联网发现，拖慢首屏；同时保留内置池兜底，发布页/README 双挂时仍能工作。
4. **全域名不可达是强制刷新的最佳触发点**：此时旧池已全死，强制重发现几乎没有额外代价，且能第一时间恢复。

## #78 主域被 SNI 阻断时，数字序号域名是隐性稳定入口（51吃瓜 51cgN.com）

**场景**：51吃瓜（吃瓜）脚本 `home` 全部 `read ECONNRESET`，主域 `51cg1.com` curl exit 35（TCP 连上 CloudFront 后 TLS ClientHello 即被 RST = SNI 阻断），和每日大赛 #76 同构。但没有发布页（GitLab/电报全 403）可用。

**关键发现**：`51cgN.com` 数字序号域名是官方稳定入口，N=3/4/5/7/9/10 实测可用，会 301 跟随到当前动态源站（如 `51cg3.yudlithp.cc`、`51cg3.hnbgsvbtr.cc`），同一 Mirages 主题同构页面。序号 1/2/6/8 已死（51cg2.com 301→死的 www.51cg1.com）。

**修法**：
1. 内置可用序号域名池 `[3,4,5,7,9,10]`，排在轮换池最前，被阻断的主域放最后兜底；
2. `requestViaNode` 内建 3xx 跟随（`[301,302,303,307,308]` + `res.headers.location` → `new URL(loc,u.href)` 递归），序号域名 301 自动落到动态源站，无需发布页；
3. 复用现成的 `HOSTS_CACHE_KEY` 持久缓存（30 天 TTL）恢复上次成功域名，失败达阈值移出轮换池；
4. 在统一抓取入口 `fetchHtmlWithFailover` 开头接 `ensureHostsFresh(false)`，覆盖 home/category/detail/search 全部 handler。

**验证**：vm 加载真脚本 + mock OmniBox.request 抛错强制走直连，home 23 条/category 23 条 pagecount=3279/search 25 条/detail 有 2 个播放源/play urls=1，7/7 + 7/7 全链路 PASS，stdout 零污染。

**通用教训**：SNI 阻断不一定只能靠发布页找域名——「数字序号域名 + 301 跟随」是另一类官方稳定入口，先 curl 一批序号（`-L -w '%{http_code} %{redirect_url}'`）再定方案；`noteHostOk` 应记录稳定入口而非 301 后的动态域名，否则下次又去撞已轮换掉的动态域名。

## #79 主站可达也要拉发布页 + 发现地址必须插主域后 + 中转页要用同构校验排除（海角网/海角论坛）

**场景**：用户要求「海角网和海角论坛在访问主站的情况下也需要从发布页获取最新地址」——不是全挂才拉，而是主站能访问也要拉（防止主站某天突然被换掉）。两脚本此前明确注释「只用内置域名池，不从发布页拉取」。

**发布源**（海角系实测）：① `hjsqn.com` 首页公告区 `<div id="marquee-list"><a href="https://hjsq2.co">最新地址...` / `<a href="https://hjsqn.com">永久地址...`；② GitHub `raw.githubusercontent.com/gekeleem096-cloud/hjsq/main/README.md`；③ GitLab `gitlab.com/hjsqn-com1/hjsqn-com/-/raw/main/README.md`；④ `hjsq2.co` 是中转页（含主题 favicon 但无 `/archives/`）。

**修法**（海角网.js v1.1.6→1.2.0 / 海角论坛.py v1.4.1→1.5.0）：
1. `parseDiscoveredHosts()` 从公告区 `<a>` + 全文 URL 正则提取，白名单域名关键字 `hjsq|haijiao|bu5du|bdpuodp|slaloxaq`，过滤 github/gitlab/x/t/discord/telegram/schema/社交。
2. `verifyDiscoveredHost()` 同构校验必须**同时**满足：body>=1000 + 含 `xqbj-list-rows|haijiao_sns|haijiao3` + `/archives/\d+/` 出现 >=3 次——只判主题字样会把 hjsq2.co 中转页误并入池。
3. `ensureHostsFresh(force)`：正常路径也调（`fetchHtml()` 首行 `ensureHostsFresh(false)`），6h 节流 + 30 天缓存；全挂时 `force=true` 强制重发现。
4. **发现域名插到主域之后、内置池之前**（`HOST_POOL.splice(indexOf(HOST)+1,0,h)`），不要 push 到池尾——实测真网 home 耗 122s 就是因为主域挂了要撞完整圈失效内置域名才轮到新地址。
5. Python 版同理：`_DISCOVERED_HOSTS.insert(0,h)` + `_site_hosts()` 里 `raw.insert(1,item)`。

**附带修复**：真网发现 hjsqn.com 新版 `xqbj-list-rows` 卡片含 3 张图 + 底部标签，JS `parseList()` 的 `<a ...>([\s\S]{0,1600}?)</a>` 上限装不下整块，只匹配到无 title 的底部小锚 → 解析 0 条。上限改 6000 后 home 20 条。Python 版用 `re.split` 按卡片切块不受影响。

**验证**：JS 发现 9/9（主站可达仍触发发现 + 缓存 + 同构校验 + 中转页拒 + home 有数据）、Python 8/8、真网端到端 home 30 条 + 发现日志「并入 hjsqn.com、066.bdpuodp.com」、仓库 12/12。

**通用教训**：
1. **「主站可达也要刷新」与「全挂才刷新」是两个不同需求**：前者防主站被悄悄换掉，后者救急。正常路径也要 `ensureHostsFresh(false)` + 6h 节流，避免每次冷启动联网。
2. **发现结果插入位置决定首屏延迟**：插池尾在主域失效时要遍历所有死域名；插主域后既保留主站优先又能在主站挂时秒切。
3. **中转页/落地页必须在发现阶段就排除**：用目标站的结构特征（列表容器 + 内容链接数）做同构校验，光看页面标题/favicon 会中招。

## #80 发布页 publish.js 的 var urls × 子域组合 + 入口域名全 301 必须显式跟随（91porna）

**场景**：用户「91porna 这个也需要在主站访问不了的情况下从发布页获取最新地址」。内置 5 域名还活着，但缺发现链路；且所有入口域名（内置 + 发现）都是 301 跳真实站，SDK `OmniBox.request` 不跟随 → 全域名被判 HTTP 301 失败 → home=0（真网实测 157s 空列表）。

**发布机制实测**：永久发布页 `dizhi9193.github.io` / `dizhi9193.pages.dev` 是 762B HTML + `publish.js?20240903`；JS 内 `var urls=['wuuvajev.cc','gijagcspv.cc','hdbhllvr.cc']` + 大学子域数组(thu/pku/fdu/sjtu/zju...) → `newestUrls.push('https://'+子域+'.'+urls[i])`，即 `thu.wuuvajev.cc → 301 → www.lxjulhji.cc`（200 同构 video-item=83）。根域裸访问 000（必须带子域）。站内 `/comic/index/links?key=home` 页「立即访问/立即进入」直链（web9.yhiwpnpf.cc / web5/7/8.dbijvkzux.cc）可补充。`gaqlkrpx.cc` 是 JumpPage 非视频站，同构校验排除。

**修法**（91porna.js v1.0.1→1.1.0）：
1. `parsePublishUrls()` 从 publish.js 的 `var urls=[...]` 提取根域 × `PUBLISH_SUBDOMAINS` 组合候选；`parseSiteLinks()` 从 links 页「立即访问/立即进入」锚文本提候选；4 并发 `verifyDiscoveredHost()` 同构校验（body≥1000 + `video-items|video-item|comic/index/detail`），凑 4 条停。
2. 发现域名 `unshift` 到 HOSTS 最前（主站挂了立刻用最新入口），6h 节流 + 30 天缓存 + 全挂 `ensureHostsFresh(true)` 强制重发现。
3. **关键**：新增 `sdkRequest(url,opts,redirectCount)` 统一包装 SDK 请求，3xx 读 `headers.location` 递归跟随（≤5 跳），替换 `requestWithRotation` 两处 + `postPlayback` 一处。没有这步，发现链路就算拿到正确域名也全被 301 判死。

**验证**：发布页发现 6/6 + 301 跟随 3/3（入口 301→real 拿 200 正文、解析标题正确、无 HTTP 301 失败日志）+ playback POST 301 跟随 3/3（正片 m3u8 `\u0026` 还原 &）+ 仓库 12/12。commit fc472f1。

**通用教训**：
1. **发布页不一定是一个地址列表页**：`publish.js` 里 `var urls[]` × 固定子域数组动态拼入口是新型发布机制，光抓发布页 HTML（762B 空壳）看不到任何域名，必须拉它引用的 JS 解析。
2. **发现链路自带跟随、主请求没跟随 = 假修复**：验证发现阶段拿到域名不等于能播，必须在主请求路径也做 301 跟随，并针对「入口 301→real 200」写专项 mock 测试。

## #81 91porna 系封面三重坑：死域名 og:image + 时效签名 + AES 加密

**场景**：用户反馈「主页和详情获取不到封面」。

**实测三重坑（同一个机制站）**：
1. **详情页 `og:image` 用死域名**：`expose.eisees.com`（DNS 已死、curl exit 6），宿主加载必失败。首页卡片 `data-src` 用 `pic.qnlycc.cn` 是活的。
2. **首页封面带时效签名**：`?auth_key=1796364002-...`，宿主拿到 URL 到真正加载间隔可能已过期。实测 `pic.qnlycc.cn` 裸取 200/54864B，且**根本不校验签名**（带 auth/auth_key 都 200）→ 直接 `u.search=""` 去签名即可。
3. **封面二进制是 AES-128-CBC 加密的**：裸取前 16 字节 `093de3b1fc4a...` 不是任何图片 magic。同系所有站共用密钥 `KEY=f5d965df75336270` / `IV=97b60394abc2fbe1`（latin1），`crypto.createDecipheriv('aes-128-cbc',...)` 解出 `ffd8ffe0...`（JPEG）。兄弟站每日大赛/51吃瓜/海角网/黑料网全同款。

**修法（v1.1.1）**：
- `normalizeCover()`：死域名映射 `expose.eisees.com→pic.qnlycc.cn` + 去 query/hash。
- `fetchCoverBinary()`：原生 http/https GET（UA/Referer/Accept-Encoding，跟 301，gzip/deflate/br 解压），超时 8s。
- `decryptCoverBytes()`：先 sniff magic，是明文直接返；否则 AES 解密再 sniff；都不是返 null（回退归一化直链）。
- `resolveCover()`/`resolveCovers()`：并发 6 worker 把封面内联成 `data:${mime};base64,${buf}`，失败回退归一化直链；Map 缓存上限 400。
- 接入 home/category/search（resolveCovers 批处理）+ detail（og:image 单张 resolveCover）。

**验证**：/tmp/pna_cover_test.js 10/10（死域名映射、去签名、data: 原样、mime 嗅探、真网内联、detail/home 封面内联、stdout 零污染）；仓库 12/12。commit 65ae1a7 已推。

**通用教训**：
1. **封面取不到先分三层查**：URL 域名是否可达（DNS/SNI）→ 是否带时效签名 → 二进制是不是加密的（`xxd` 看 magic，不是 `ffd8/8950/474946` 基本就是 AES）。三层解法完全不同，别混为一谈。
2. **同系站共用加密密钥**：一个站破解出的 AES KEY/IV（如 `f5d965df75336270`/`97b60394abc2fbe1`）在新站封面解密先直接复用试，命中率极高。

## #82 宿主节点级 SNI/网络阻断：本地 curl 200 但宿主 ECONNRESET → 多域名健康度轮换 + 成功后全局切 HOST

**场景**：用户贴宿主日志 `[91短剧] [home] ... 失败 url=https://91crdjai.com/ 原因=read ECONNRESET → class=4 list=0`。本地 `curl https://91crdjai.com/` 却 200。

**根因**：同一域名在不同出口节点解析/连通性不同——本地可达 ≠ 宿主沙箱节点可达（节点级 SNI/网络层阻断，与每日大赛 #76 同构）。单域名写死必挂。

**修法（v1.3.1）**：
1. `const HOST` → `let HOST`，新增 `HOST_POOL=[主域, crdj.net, 91crdj.com, www.91crdjai.com]`（备用域须先实测同构：相同卡片 class + 标题 + 封面结构）。
2. `hostHealth`/`hostOrder()` 按失败次数排序，`markHost(host, ok)` 成功清零失败计数。
3. `swapHost(url, newHost)` 用 `new URL` 只换 origin、保留 path/query，把任意请求 URL 映射到候选域。
4. `fetchHtml()` 外层 `for (const host of hostOrder())` 逐域尝试；成功后 **`HOST = host` 全局切换**——这一步是关键，让 `absUrl()`/`headers()`/`postPlayback()`（播放 POST 接口）全都自动跟着用可用域，避免「列表域切换了但播放还在打主域」。

**验证**：/tmp/crdj_test.js 10/10（主域抛 ECONNRESET→crdj.net 返回真实 57 卡片、HOST 已切换、切换日志、下游 vod_id 规范、全挂安全返回空不抛异常、CRDJ_HOST 环境变量覆盖）；仓库 12/12。commit bd0a57c 已推。

**通用教训**：
1. **「本地 200 宿主 RST」不等于站点挂了**：先 curl 几个备用域确认同构，再上多域轮换，别急着重写解析逻辑。
2. **切换 HOST 必须全局**：只改 `fetchHtml` 里的请求域而 `absUrl`/播放接口仍用旧 `const HOST`，会出现「首页有数据但播放全挂」的半修复。把 HOST 变 `let` 并在首次成功时整体切换，是最省事且不易遗漏的做法。

## #83 主站优先 + 失败才懒发现发布页：域名策略的正确默认行为

**场景**：用户修黑料网.js 主页加载不出来，明确要求「默认访问主站，主站访问不了的情况下再从发布页拉取地址」。

**实测**：黑料网域名池 4 个域里 2 个（heiliao.com/fyd4t.dfewgvwi.cc）curl exit 35（节点级 RST），另 2 个 301 迁到新域；发布页 hlwi9.com（200 可达）用 `<a class="tz-line" href="...">` 列出 3 条当前线路（z5ine.cbkkfckl.cc / 0du3k.qqvmkhud.cc / d16nzzf8yas5n5.cloudfront.net），实测均 200 且同构（62 个 video-item + /archives/）。

**要点**：
1. **主站优先是默认行为**：`MAIN_HOSTS=[主站,...]`，`HOSTS` 初始只含主站；正常路径绝不访问发布页（避免每次都请求发布页浪费时间、也给发布页施压）。
2. **懒发现只在失败后触发**：第一轮主站全挂 → `discoverHostsFromPublish()` 拉发布页 + 同构校验（video-item + /archives/）→ 并入 HOSTS → 立即重试。每进程只发现一次（hostsDiscovered 标志）。
3. **缓存**：发现结果写 `hlw:hosts:v1` TTL 12h；下次冷启动主站挂时先读缓存，命中就不联网。
4. **关闭开关**：`HLW_NO_DISCOVER=1` 时主站挂就安全返回空，不拉发布页。
5. **重定向跟随**：axios 显式 `maxRedirects:5`，站点 301 迁移（sv8zj→cbkkfckl）才不会误判失败；发布页抓取用原生 http/https 自写跟随。

**验证**：/tmp/hlw_test.js 13/13（主站可达不拉发布页、主站挂拉发布页出列表、缓存命中不联网、开关关闭安全空）；仓库 12/12。commit 待推。

**通用教训**：
- **「默认访问主站」和「发布页兜底」不矛盾**：把发布页当失败后的降级路径而非首选，既满足用户默认行为要求，又保留自动恢复能力。关键是把发现逻辑封装成「第一轮失败后才调用」的函数，而不是在 fetchHtml 开头就 ensureHostsFresh。
- **发布页也要同构校验**：hlwi9.com 页面里混有 APP 下载/导航/永久线路（非视频站），必须按 tz-line-name 排除 + 抓候选页验证 video-item/archives，否则会把无关站并入域名池。

## #84 DASH/4K 线路「加载不出来」先看宿主兼容性，别再预检分片

**场景**：用户报洛雪.js 4K 线路加载不出来（v2.3.4 已修过一次 403/低清，仍复现）。

**实测**：4K 官方解析命中 `hc.fuyingapi.top/bz/4KCache/*.mpd` 内容完全健康（3840×2160 / 9.5Mbps / avc1.640033），视频/音频分片带 Range 全 206、裸 GET 能正常拉流、带任意 Referer/Origin 都 206。真正原因是：TVBox/UZ/CatVod 端普遍不支持 DASH(.mpd) 清单且**只取 urls[0]**，而旧版只要用户主动选了 4K 官方线路（meta.r 有值）就把 .mpd 排首位，这些端拿到清单直接加载失败。同仓库 `影视/颜色/HStream.js` 早有成熟模式：`const mp4Only = ["tvbox","uz","catvod"].includes(clientFrom)`。

**修法**：宿主感知排序——`const dashSupported = ["tvbox","uz","catvod"].indexOf(from.toLowerCase()) < 0`；不支持 DASH 的端 `userPickedRoute` 强制 false，HLS 兜底/HLS 嗅探流 unshift 到 urls[0]、DASH 退次位；支持 DASH 的端（web/ExoPlayer）维持 DASH 首位拿满 4K。

**验证**：同一 playId，`from=web` → urls[0]=4K .mpd；`from=tvbox` → urls[0]=jimaoys92 HLS（可播 200）、.mpd 退次位，日志有「宿主 tvbox 不支持 DASH」。仓库 12/12。commit 72f5e33。

**通用教训**：
1. **mpd 健康 ≠ 能播**：宿主解码能力是播放链路的一环，清单/DASH 类资源要按宿主能力分流（HStream.js mp4Only 是直接可抄的先例）。
2. **别用 Range 预检分片判活死**：v2.3.4 已证伪——同一分片带 Range 206、不带 200 全健康，但连续快请求会被 upos 限流成 403，预检反而误杀好 mpd；本次坚持"命中即信、零预检"，只读代码级排序，不碰网络探测。
3. **不要在"DASH 首位 vs HLS 首位"反复摇摆**：v2.3.3 改 DASH 首位、v2.3.0 改 HLS 首位，来回横跳。正解是按 `context.from` 分宿主，让两派各取所需，而非全局二选一。

## #85 给 Cloudflare 全封站点写源：API 路径靠搜索索引拼，字段用多别名兜底

**场景**：用户要求给 `https://www.xgshort.com/`（西瓜短剧）写源。本机/宿主 curl 全部 HTTP 403（`Attention Required! | Cloudflare`，cf-ray -AMS），多 UA / http / www / m / api 子域 / 常见接口路径全封；FlareSolverr 未部署、r.jina.ai / wayback / 各类 CORS 代理全挂；源码站 gittea.dev 需登录。

**突破**：Exa/Bing 搜索索引泄漏了 tvbox_collect 仓库现成「小果短剧.py」的源码片段，逐条精准拼出权威 API 路径与字段：`GET /api/home/categories`、`GET /api/home/gethomemodules?channeid=1`（data.modules[].seriesList[]）、`GET /api/video/episodes?seriesShortId={sid}&page=1&size=200`（episodes[]）、header `Referer/Origin + Bearer token`；站内有 `/comic/index/links?key=home` 直链页。token 硬编码 exp 已过期 → 改环境变量 `XGSHORT_TOKEN`。

**写法**：站点不可达无法真网验证 → 字段做多别名兜底（`seriesShortId/shortId/id` × `cover/poster/pic`，`episodes/episodeList/videoList` × `playUrl/videoUrl/downloadUrl`），路径多候选轮询（`/api/search/result?keyword=`、`/api/video/search?keywords=`、`/api/list/getlist?categoryId=` 等），域名池 www/m + 环境变量覆盖；CF 拦截自动识别（403/429/503 + `Attention Required|Cloudflare|Just a moment`）→ 可选 FlareSolverr `request.get` 直接返回 solution.response + cookies + UA。

**验证**：vm 加载真实脚本 + mock SDK/axios，18/18（五方法字段映射/分页/直链播放/API播放/CF兜底/全挂安全/stdout零污染），仓库 12/12。

**通用教训**：
1. **站点被 CF 封不等于没法写源**：搜索引擎索引 + 第三方现成源（tvbox_collect 等）= 可用的 API 契约来源，比盲猜强。
2. **不可验证的字段必须多别名兜底**：`pick(obj,[alias...])` + `firstArray(...)` 一套写进去，真实站点字段名稍变也不至于全空。
3. **被别人抢先建同名文件时先查再改名**：本次并发会话先在 `短剧/西瓜短剧.js` 建了 xiguaduanju.com 源，rebase 触发 add/add 冲突；后用「改名→最终用户要求替换→恢复原文件名并 bump 版本」解决。push 前必 `git fetch` + rebase。

## #86 宿主报 json cannot unmarshal string：不是返回值错，是 stdout 被日志污染

**场景**：西瓜短剧 v1.2.2 在宿主上每个方法都报 `执行脚本方法失败: 解析首页响应失败: json: cannot unmarshal string into Go value of type models.SpiderHomeResponse`，category 同样报 `models.SpiderCategoryResponse`。脚本返回值本身是合法对象（vm 端到端 15/15 全过）。

**根因**：Go 宿主从 node 子进程 **stdout** 读第一个 JSON 值当响应。部分宿主版本的 `omnibox_sdk.log` 会把日志以 `JSON.stringify({level,message})` 写进**同一个 stdout**，Go 读到的第一个值是个 JSON **字符串**，直接 unmarshal 失败——真正的响应还没轮到。

**复现方法（关键，值得复用）**：在 `/tmp/xxx_out/node_modules/` 造两个 stub 包，`omnibox_sdk.log` 实现成 `process.stdout.write(JSON.stringify({level,message}))`，`spider_runner.run` 实现成"调用方法 → 把结果 JSON 写 stdout"；然后 `NODE_PATH=/tmp/xxx_out/node_modules node 脚本.js`，用管道把 stdout 逐行 `JSON.parse` 打类型。污染型 SDK 下会看到 `0 JSON object keys=level,message`，即第一条是日志信封。

**修法**：脚本加载最早期（require 之后、任何业务代码之前）劫持 `process.stdout.write`：
- 完整 JSON 且解析出 **object/array** 且**不是日志信封** → 放行；
- 完整 JSON 但值是 string/number/boolean/null → 改走 stderr；
- 纯文本行 → 改走 stderr；
- 以 `{`/`[` 开头但还没闭合 → 进入 `inJson` 透传态，累积到能 parse 再判定，避免截断多行响应被误杀。
- 日志信封识别：key 全落在 `{level,message,msg,time,timestamp,ts,logger,caller,error,stack}` 且含 level/message/msg —— **只做"全部 key 都是日志 key"判定**，绝不能只判"含 level"，否则真实响应里带 level 字段会被误杀。

**验证**：污染型 SDK 下四个方法 stdout 均只剩 1 行且为 object（`class,list` / `page,pagecount,total,limit,list` / `list`）。仓库已有同款通用模块 `tools/omnibox-stdout-guard.js`（可 `NODE_OPTIONS=--require` 全局注入），单脚本内联版见 `影视/采集/饭搭子影视.js`。

**v1.2.4 补刀（关键，v1.2.3 的守卫位置错了）**：v1.2.3 把守卫放在 `require("omnibox_sdk")` **之后**，宿主仍报 unmarshal string。原因是 SDK 可能在 `require` 那一刻就把 `process.stdout.write` **bind 成常量**（`const W = process.stdout.write.bind(process.stdout)`），之后脚本再改 `process.stdout.write` 已经晚了。复现方法：stub SDK 里写 `const W = process.stdout.write.bind(process.stdout); exports.log = (l,m)=>W(JSON.stringify({level:l,message:m}))`，此时 v1.2.3 的 stdout 第一行仍是 `obj level,message`。修法：**守卫 IIFE 必须放在所有 `require` 之前**（文件里紧跟在头注释之后）。改完两种 SDK 风格（require 时绑定 / 调用时现取）stdout 都只剩 1 行且为响应对象（172B，keys=class,list），日志全部落到 stderr。

**v1.2.5 再补刀（真正的坑在这）**：v1.2.4 把守卫前置到 require 之前，宿主**仍然**报 unmarshal string。最终确认宿主 SDK 是 **`fs.writeSync(1, ...)` 直接写 fd 1**，根本不经过 `process.stdout.write`——劫持 JS 层的 write 永远拦不到。修法：守卫里再加一道 **fd 级重定向**，把 `fs.writeSync` / `fs.write` 对 `fd === 1` 的调用改成 `fd = 2`：
```js
const origWriteSync = fs.writeSync.bind(fs);
fs.writeSync = function (fd, ...rest) { if (fd === 1) fd = 2; return origWriteSync(fd, ...rest); };
```
同时把 `looksScalar` 判定补上（`"..."` / 数字 / true/false/null 这类 JSON 标量行一律转 stderr）。验证矩阵：
| SDK 写法 | 修前 stdout | 修后 stdout |
|---|---|---|
| 调用时现取 `process.stdout.write` | 日志 + 响应 | 172B 纯响应 |
| require 时 bind 成常量 | 日志 + 响应 | 172B 纯响应 |
| `fs.writeSync(1, ...)` 直写 fd | 日志 + 响应 | 172B 纯响应 |
| `--require` 预加载后再 bind | 日志 + 响应 | 1804B（预加载那行脚本管不到，但脚本自身日志已清） |
注意：预加载场景下脚本无能为力（绑定发生在脚本执行前），这种只能靠宿主侧 `NODE_OPTIONS=--require tools/omnibox-stdout-guard.js` 或调整 SDK。

**附带发现**：宿主并行调 `category(1/2/3/4)` 时，Cloudflare 对同 IP 突发请求直接返 403（单独串行探测 4 个频道全 200/39934~43618B）。修法：全局串行闸门 `withGate()`（promise 链 + 相邻请求最小间隔 `XGSHORT_MIN_GAP` 默认 700ms）+ 仅对 `CF blocked|ECONNRESET|ETIMEDOUT|socket hang up|EPIPE|HTTP 5xx` 退避重试（1.2s/2.4s），401 这类确定性错误不重试。并发闸门实测：4 个并发 category 间隔 306/305/303ms、全 200。

**通用教训**：
1. **"返回值是对象却报 unmarshal string" = 先查 stdout 污染，别改返回值结构**。判据：vm 端到端通过但宿主失败，且报的是 `into Go value of type models.SpiderXxxResponse`。
2. **stdout 守卫必须识别日志信封**，只放行"非日志的 object/array"；只判类型不判信封会把 `{level:...}` 日志当响应放过去。
2b. **守卫必须装在 require 之前**：SDK 若在 require 时 `bind` 了 write，装晚了等于没装。这是最容易漏的一步——本地用"调用时现取"的 stub 测会全绿，宿主上照样炸。
2c. **劫持 `process.stdout.write` 还不够，必须同时劫持 `fs.writeSync`/`fs.write` 的 fd 1**：很多 SDK 直接 `fs.writeSync(1, ...)`，JS 层守卫形同虚设。测试时必须造 4 种 stub SDK（现取 / require 时 bind / fs.writeSync / --require 预加载）逐一验证，只测一种必然漏。
3. **CF 站点别让宿主并发打**：宿主会同时调多个分类，必须脚本内串行化 + 最小间隔，否则 403 是自找的。

## #87 同出口 IP 下浏览器 200、Node 403 WAF硬封 = TLS 指纹（JA3/JA4）不匹配

**场景**：西瓜短剧 v1.2.5 已确认（a）宿主出口与浏览器走**同一个代理**（`192.168.0.103:7893`，`cdn-cgi/trace` 显示 `ip=114.207.172.165 loc=KR colo=HKG` 且**出口稳定**），（b）`cf_clearance` cookie 和 Bearer token 都带上了，（c）stdout 污染已修干净。但 API 仍稳定 403：`CF 拦截 status=403 判定=WAF硬封(IP/地区) title=Attention Required! | Cloudflare len=5662`。**同一台机器、同一个代理，浏览器打开页面 200 正常。**

**根因**：Cloudflare 对 API 端点做 **JA3/JA4 TLS 指纹识别**。Node 默认 ClientHello（cipher 顺序、扩展集合、椭圆曲线偏好、签名算法顺序）与 Chrome 差异极大，被判成脚本流量直接硬封。这与 IP 无关——"WAF硬封(IP/地区)"只是 CF block 页的默认文案，不能当 IP 被封的证据。

**判据（怎么区分"IP 被封"和"指纹被封"）**：
- IP 被封：换出口（换个代理/换台机器）立刻 200。
- 指纹被封：**同一出口**浏览器 200、Node 403，且 `cdn-cgi/trace` 显示出口稳定。
- 本站 `cdn-cgi/trace` 能正常 200 读出来，说明网络层与 CF 边缘连通正常，403 出在应用层判定。

**修法**：把 `tls.connect` / `https.request` 的参数对齐到目标浏览器（Chrome 134）：
```js
const CHROME_TLS = {
  ciphers: ["TLS_AES_128_GCM_SHA256","TLS_AES_256_GCM_SHA384","TLS_CHACHA20_POLY1305_SHA256",
    "ECDHE-ECDSA-AES128-GCM-SHA256","ECDHE-RSA-AES128-GCM-SHA256", /* ... 共 15 项，TLS1.3 在前 */].join(":"),
  ecdhCurve: "X25519:P-256:P-384",
  sigalgs: ["rsa_pss_rsae_sha256","rsa_pss_rsae_sha384","rsa_pss_rsae_sha512",
    "ecdsa_secp256r1_sha256","rsa_pkcs1_sha256", /* ... */].join(":"),
  minVersion: "TLSv1.2",
  maxVersion: "TLSv1.3",
  ALPNProtocols: ["http/1.1"],   // 关键：见下
};
```
`ALPNProtocols` **必须只留 `http/1.1`**：本脚本用原始文本发 HTTP/1.1 请求，若 ALPN 谈成 `h2` 会收到 HTTP/2 二进制帧而解析失败（实测 Chrome 指纹下 ALPN 默认谈成 h2）。JA3 指纹主要看 cipher/扩展/曲线，ALPN 影响很小，牺牲它换请求能跑通是值得的。

**验证**：`tls.connect({host:"www.cloudflare.com", ...CHROME_TLS})` 握手成功，`proto=TLSv1.3 alpn=http/1.1 cipher=TLS_AES_128_GCM_SHA256`，顺序与 Chrome 一致。

**通用教训**：
1. **"WAF硬封(IP/地区)" 这个判定文案不可信**：它只是 CF block 页的默认标题，IP 被封和指纹被封长得一模一样。真判据是"同出口换客户端是否恢复"。
2. **CF 站点 403 排查顺序**：①出口 IP 是否稳定（`cdn-cgi/trace` 连打两次比对）→ ②cookie/token 是否同 IP 同 UA 签发 → ③**TLS 指纹是否像浏览器** → ④是否并发过猛被限流。前三项都过还 403，基本就是第 3 项。
3. **纯 Node 想过 CF 指纹检测，能做的只有 cipher/curve/sigalgs/ALPN 对齐**；扩展顺序（JA3 的核心）Node 无法控制，所以指纹只能"接近"不能"相同"。真要过，得用 curl-impersonate / 真实浏览器（FlareSolverr）。

## #88 详情页没有播放按钮：detail() 在选集失败时返回了空 vod_play_sources

**场景**：用户反馈西瓜短剧「详情页没有播放按键」。宿主不报错，`detail()` 也"执行成功"，但详情页没有可点的分集。

**根因**：`detail()` 只在 `eps.length > 0` 时才构造 `vod_play_sources`，选集接口一失败（401 / 超时 / 结构变化）就返回：
```js
const sources = eps.length ? [{...}] : [];        // 空数组
vod_play_from: sources.length ? "西瓜短剧" : "",  // 空字符串
vod_play_url:  eps.length ? "..." : "",           // 空字符串
```
宿主拿到全空的播放字段 → 详情页无播放按钮。**这是"静默失败"，日志里只有一条 error，UI 上表现为"没反应"。**

**修法（三层）**：
1. **永远给播放入口**：`eps` 为空时兜底 `[{ name: "播放", playId: id }]`，`vod_play_from` 恒为 `"西瓜短剧"`，`vod_play_url` 兜底 `播放$${id}`。让 `play()` 有机会再去取一次。
2. **元数据兜底**：选集挂了不代表元数据没有——从首页/分类结果里按 `vod_id` 找同一条（带 5 分钟缓存 `HOME_CACHE`），补 `vod_name / vod_pic / vod_content / vod_remarks`。
3. **递归提取分集**：不赌字段名。`findEpisodeArrays()` 深度 ≤6 递归遍历整个响应，找出"元素含播放地址字段"的对象数组，取最长的那个。字段名集合放宽到 `playUrl/videoUrl/url/m3u8/mp4/downloadUrl/src/video_url/play_url/fileUrl/link`。这样即使站点把选集藏到 `data.result.playlist.items` 这种深埋结构也能捞出来。

**诊断增强**：`describeShape(obj)` 把响应骨架打成一行日志（深度 3、每层最多 12 个 key），例如：
```
detail id=EhfvDH2PEqX episodes=2 resp={code:200,data:{series:{title:"小姨是坏人？",coverUrl:"h...
```
这样下次结构变化时，从日志就能看出选集藏在哪一层，不用再靠猜。

**play 侧同步加固**：媒体后缀白名单 `\.(m3u8|mp4|flv|mkv|ts|mov|webm)` 判定直链；`/series/{id}` 形式的 URL 先抽 ID 再走选集接口；选集失败兜底抓剧集页 HTML 用正则捞 `.m3u8/.mp4`；非媒体 URL 交给宿主嗅探（`parse: 1`）。

**验证**：专项测试 15/15（401 场景仍有播放入口 + 元数据兜底 + 深埋结构递归提取 + 正常结构 + play 兜底 + 骨架日志），端到端 15/15，仓库回归 12/12。

**通用教训**：
1. **`vod_play_sources` 绝不能为空**：哪怕只有一个"占位播放入口"，也比空数组好——空数组 = 详情页没按钮 = 用户直接认为脚本坏了。这条应该当成写源的硬性约束。
2. **详情页"没按钮"优先查 detail 返回结构，不是查站点**。宿主不报错说明 detail 正常返回了，问题一定在返回体字段。
3. **分集解析别赌字段名，加一层递归兜底**：站点改版时字段名/层级都会变，递归找"像分集数组"的结构比逐个枚举 key 更耐操。

## #89 两个静默坑：分集只有 shortId 没 URL；不完整 JSON 分片先写 stdout 导致 unmarshal string

**坑一：分集对象只有 shortId、没有播放地址字段**
用户实测日志 `detail id=uu8ekKtktpD episodes=0 resp={code:200,data:{...list:[88]({...}),total:88...}}`——选集接口明明返回 200 且 `data.list` 有 88 条，但 `mapEpisodes` 解析出 0 集。原因：`mapEpisodes` 只认地址字段白名单（`playUrl/videoUrl/url/...`），而这 88 条的字段是 `{seriesShortId,shortId,title,sort,epName}`——**只有分集 shortId，没有任何 URL**。真网结构：
```json
{"code":200,"data":{
  "seriesInfo":{"id":26322,"title":"...","coverUrl":"...","mediaUrl":"","fileName":"","mediaId":"",...},
  "userProgress":{"currentEpisode":1,"currentEpisodeShortId":"QtEusPH4gXk",...},
  "list":[{"seriesShortId":"uu8ekKtktpD","shortId":"QtEusPH4gXk0","title":"第1集","sort":1,"epName":"第1集"}, ...共88条],
  "total":88,"page":1,"size":1000,"hasMore":false,"currentEpisode":"01"
}}
```
修法：
1. 地址白名单补 `mediaUrl`（seriesInfo 就用这个 key，分集极可能同构）并放最前。
2. 新增 `EP_ID_KEYS=[shortId,episodeShortId,epShortId,seriesShortId,episodeId,epId,id,vid]`，`mapEpisodes` 返回 `{name,url,epId}`，**url 为空但 epId 存在也保留**（`.filter(x=>x.url||x.epId)`）。
3. `findEpisodeArrays` 判据放宽：元素带地址字段【或】带分集 ID 都算分集数组（原来只按地址找，全漏）。
4. `detail` 的 playId 用 `e.url || e.epId`，`vod_play_url` 用 playId 拼；**88 集全部作为独立分集入口**（不再只给一个兜底按钮）。
5. 加 `epKeys` 诊断日志：`detail ... epKeys=[seriesShortId,shortId,title,sort,epName] ep0={...}`——下次结构再变，直接从日志看字段名，不用猜。

**坑二：不完整 JSON 分片先写 stdout → json: cannot unmarshal string**
之前 stdout 守卫遇到 `JSON.parse` 失败的 chunk，会 `state.inJson=true` 并**立刻 `origOut(chunk)`** 再等后续。若 SDK 把「多行日志」攒在同一个 chunk 写出（如 `{"level":..}\n{"level":..}\n`），整段 parse 失败但被原样写进 stdout → 宿主读到的第一段是字符串 → `json: cannot unmarshal string into Go value of type models.SpiderHomeResponse`（89ms 就失败、连脚本日志都没有，就是这么来的）。
修法：`state.inJson` 时**只缓冲不写**，攒到 `parseOk(pending)` 才 `flushPending()` 决定去处；整段能解析且是非日志信封对象 → stdout，否则 stderr；超过 `MAX_PENDING=4MB` 兜底 flush；`process.on("exit")` 兜底 flush。五种 SDK 风格（含攒批写同一 chunk）全部 stdout 纯 JSON。

**验证**：真网 88 集场景专项 8/8（88 集全解析、playId=shortId、vod_play_url 88 段、epKeys 日志）、detail 专项 15/15、端到端 15/15、仓库 12/12、stdout 五风格全纯。

**通用教训**：
1. **分集解析不能只认 URL**：很多站点的选集接口只给分集 ID，播放地址要二次换取。playId 必须接受"短 ID"，`play()` 里再解析。
2. **`vod_play_sources` 的分集条目 url 为空不等于没数据**——先看有没有 ID 字段。
3. **stdout 守卫：不完整的 JSON 绝不能先写出去**。宁可缓冲到能判定，也不能"先写再补"，否则宿主第一行永远可能是日志字符串。
4. **诊断日志要打原始字段名**（`epKeys=[...]` + `ep0={...}`），这是结构变化时最快的定位手段。

## #90 播放链路：分集 shortId 必须二次换取地址；字段名未知时全文正则兜底

**场景**：v1.2.8 修好了详情页显示 88 集，但点某一集播放时 `play()` 拿到的是分集 shortId（如 `QtEusPH4gXk0`），原代码把它当剧集 ID 再取选集，拿不到真实地址。

**关键线索**：探测发现 `/api/video/episodes?episodeShortId=QtEusPH4gXk0` 返回 **401（端点存在且需鉴权）** 而非 404——说明这是按分集取地址的正确接口。而用户宿主上鉴权请求是通的（detail 能拿到完整 88 集）。

**修法**：
1. `play()` 收到 ID 时，依次尝试两个端点：`episodeShortId=<id>`（分集）和 `seriesShortId=<id>`（剧集），取第一个能捞出地址的。
2. 新增 `extractMediaUrls(obj)`：把响应对象 `JSON.stringify` 后，用正则 `/https?:\/\/[^"'\s<>\\]+?\.(m3u8|mp4|flv|mkv|ts|mov|webm)(\?...)?/gi` 全文捞媒体地址，处理 `\/` 和 `&amp;` 转义。**字段名未知时这是最稳的兜底**——只要响应体里出现播放地址就能拿到，不用赌 key 名。
3. 结构化解析作为次级：只取带 URL 的分集。
4. 剧集页 HTML 兜底也改用 `extractMediaUrls`。

**验证**：play 链路专项 6/6（分集ID全文提取、结构化、episodeShortId 空回退 seriesShortId、直链透传）、detail 15/15、真实88集 8/8、端到端 15/15、仓库 12/12。

**通用教训**：
1. **点分集播放拿到的是分集 ID，不是剧集 ID**——`play()` 要能区分两者，分集 ID 走对应的换取端点。
2. **端点存在性可以用 401 vs 404 判断**：401 = 路径对但需要鉴权，404 = 路径不存在。代理不转发鉴权头时，这是唯一能确认端点的方法。
3. **字段名未知就用全文正则捞地址**：比逐个枚举 key 更耐站点改版，代价是可能捞到无关地址（用后缀白名单和去重控制）。
4. 本地沙箱连不上用户局域网代理（`192.168.0.103`）——带鉴权的真实响应只能在用户宿主侧验证，我这边只能靠端点存在性 + 结构推断。

## #91 无 UA 直接 465 的站：先补浏览器 UA 再判断站点是否可做

**场景**：给 `https://tv.xingbke.cc/` 写源，`curl` 首页得到 `HTTP/1.1 465` + `Content-Length: 0`（空 body），一度以为是站点挂了或彻底反爬。补一个 Chrome UA 后立刻 `200 / 61381B`，标题、`<meta>` 全部正常。

**判据**：
1. 状态码是 **465**（非 403/503）+ body 长度为 0 + DNS/TCP 都通 —— 这是 nginx 侧按 UA 分流的典型表现，不是 WAF 也不是死站。
2. 先换 UA 再换 IP/代理。UA 是最便宜的一次尝试，UA 不通才需要往 TLS 指纹、cf_clearance 方向排查（见 #87）。
3. 脚本里所有请求统一带 `UA` 常量，并在 `fetchHtml()` 里把 465 映射成明确的中文错误（「HTTP 465（站点按 UA 分流，请检查 UA 是否被拦截）」），否则用户只看到一个裸状态码无法自救。

**附带教训（同一站）**：
1. **卡片封面 `img src` 可能是占位图**：`<img src="/assets/statics/images/loading.jpg" data-cover="https://cdn.../x.png">`。取图必须先看 `data-cover`/`data-src`/`data-original`，只看 `src` 会全站显示同一张 loading 图。
2. **广告卡混在列表里**：`class="seo-media-card seo-ad-card info-row__item"`，用 `.seo-media-card` 选卡片时必须显式跳过 `seo-ad-card`，否则列表里混进无 `vod_id` 的空项。
3. **分页正则只扫分页容器**：`<nav class="seo-pagination">` 内部才有页码链接，全页扫数字会被时长、播放量、ID 命中，导致 `pagecount` 变成天文数字。
4. **多 CDN 线路是同一个正片**：`const cdn_lines=[{cdnLine, cdnName}...]` + `#article-videos[data-url]`，真实地址 = `cdnLine + data-url`。**每条线路要各自成为一个 `vod_play_sources`**，不要做成「一条线路里两个分集」——那会让用户以为有两集。
5. **老片分片 403 是站点侧失效，不是脚本问题**：2025 年的片子 m3u8 本体 200，但 `.ts` 与 key 全 403；2026 年新片分片 206 正常。脚本**不要**做分片预检判活死（会误杀新片，同 #71），直链 `parse=0` 交播放器即可。
6. **搜索路由要实测**：该站只有 `/search/{kw}/` 有效，`/search-page/?s=`、`?q=`、`?keyword=` 全部返回 0 条但不报错 —— 静默空结果比 404 更容易误判成「解析写错了」。

**验证**：真网 22/22（home 20 条 / category cate4 77 页 / g3→cate33 120 页 / archive 94 页 / search 208 页 / detail 2 线路 / play parse=0 带 Referer），仓库回归 12/12，stdout 零污染。

## #92 464/465/466 三级风控码：本地打不出不代表站点没拦，要看「能否重试恢复」

**场景**：性巴克源上线后宿主报 `home 失败: HTTP 466`，但我本地同一 UA、同 IP、连打 37 次全部 200，怎么调请求头都复现不出来。

**风控分级实测（2026-12-09）**：

| 状态码 | 触发条件 | 是否可重试 |
|---|---|---|
| 464 | 请求**没带** `User-Agent` | 否（补 UA 即可） |
| 465 | UA 在**黑名单**：`curl/*`、`python-requests/*`、`Go-http-client/*`、`okhttp/*` | 否（换 UA 即可） |
| 466 | 第三级判定，宿主侧偶发；同一域名连打 3 次 466 后第 4 次就 200 | **是** |

**判据（决定性）**：日志里「466 → 466 → 466 → 200 执行成功」，**同一个源连续失败后自己好了**——这就是可重试的瞬时判定，不是 UA 问题也不是死站。反过来说：如果 466 永远不变，才该往 IP 封禁方向查。

**修法**：
1. **域名池 + 换域重试**。先确认池里各域名是否同构（首页卡片数、分类页状态码一致），再看 DNS 是否落在不同 IP 段——性巴克四个域名完全同构，但 `www` 在 `23.248.229.x`、其余三个在 `156.247.54.x`，换域即换 IP 段。
2. `fetchHtml` 拆成 `requestOnce`（只返回 `{code, body}`，不抛状态码错误）+ `fetchHtml`（按域名池顺序试，466/429/5xx/网络异常 → 下一个域 + 退避 `400ms*n`）。
3. **每个域名只试一次**：`maxTry = order.length`，别写成 `order.length + 1`（那会重复打第一个域名，日志里出现「已尝试 5 个域名」但池里只有 4 个）。
4. 成功后**全局切换 `HOST`**，让 `Referer`、`absUrl()`、后续请求全部跟随新域名——否则页面里的相对链接仍指向已被风控的老域名。
5. 464/465 直接抛明确中文错误，不参与重试（UA 问题重试无意义，只会浪费 4 次请求）。

**验证方式（本地打不出 466 时怎么测）**：写一个 mock `axios`，按 hostname 返回伪造的 `{status:466}`，其余 host 透传真网请求。这样能精确验证「换域重试」「全 466 安全降级」两条分支——性巴克实测：部分 466 → home=20 且日志显示域名切换；全 466 → 4 个域各试一次后安全返回空列表不抛异常。

**通用教训**：
1. **本地全 200 ≠ 脚本没问题**。宿主和本地出口 IP、网络栈、并发时序都不同，风控按「请求特征 + 频率 + IP」多维判定，本地复现不出很正常。
2. **判断能否重试看日志时序，不要看状态码字面**。「失败几次后自己成功」= 可重试；「一直失败」= 需要换 IP/换域。
3. **非标准状态码（46x）几乎都是自定义风控**，nginx 默认不会产生。见到 46x 先想「按什么特征分级」，再想「怎么绕过这一级」。

## #93 播放一直转圈：m3u8 本体 200 但分片 403，说明源文件已被站点删除，只能过滤不能修

**场景**：性巴克源列表和详情都正常，点播放一直转圈。抓详情页 `data-url` 得到 m3u8 地址，curl 该 m3u8 → **200 / 41KB**，内容完整（`#EXTINF` + 分片列表都在）。但播放器就是不动。

**决定性探测**：把 m3u8 里的第一个分片单独 curl →

```
HTTP 403
<?xml version="1.0" encoding="UTF-8"?>
<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>
```

`#EXT-X-KEY` 的 key 同样 403。**m3u8 是静态文本（存在），分片和 key 是媒体对象（已删除）**，播放器拿到播放列表后拉不到任何一片，就永远停在 loading。

**穷举验证「不是 header 问题」**（都 403）：
换 `Referer`（站点/CDN/空）、`Origin`、带站点 Cookie、`Sec-Fetch-*` 全套、`HEAD` 方法、`http` 协议、把分片 host 换成站点自己的 CDN（`6hfet45t` / `rgdgdv`）、去掉 `hc104` 路径前缀、加 `?x=1` query —— 全部 403，响应体恒为 CloudFront 的 `AccessDenied`。**对象级删除，任何客户端手段都救不了。**

**判据（可静态区分，不用预检分片）**：看 m3u8 的路径前缀就够了。

| m3u8 路径 | 分片状态 | 结论 |
|---|---|---|
| `/video/{日期}/...` | 200（约 4MB/片） | 可播 |
| `/laosiji/{日期}/...` | 403 AccessDenied | 站点已删除，永久不可播 |

抽样：老片 15/15 首分片 403；新片 12/12 首分片 200。

**关键：列表入口的片源构成差异极大**（这决定了「首页能不能播」）：

| 入口 | `/laosiji/` 老片 | `/video/` 新片 |
|---|---|---|
| `/`（站点首页） | 100% | 0% |
| `/archive-page/`（默认排序） | 100% | 0% |
| `/archive-page/?sort=hot` | 0% | **100%** |
| `cate33 / cate107 / cate121 / cate140` | 0% | **100%** |
| `cate4 / cate20 / cate55` | 100% | 0% |
| `cate44` | ~40% | ~60% |
| `cate92` | ~95% | ~5% |

站点首页恰好 100% 是老片（2025-12-01~02 的批量导入），所以「首页能显示但点进去全转圈」是必然结果。

**修法**：
1. **不预检分片**（那会让每个详情请求多一次网络往返，且新片也会被误杀——同 #71）。改用**路径前缀静态判定** `isDeadMedia(url)`：命中 `/laosiji/` 即判死。
2. **首页换数据源**：`home` 改用 `/archive-page/?sort=hot`（100% 可播），而不是 `/`。
3. **默认排序改 hot**：`archive` 的 filter 从 `new` 改 `hot`，文案写明「热门（可播放）/ 最新（多为已失效）」。
4. **detail 隐藏死线路**：过滤后若一条不剩，在 `vod_content` 开头插入明确提示，并引导用户去可播分类。
5. **play 拦截要放在直链分支之前**：`play()` 通常先判「是不是 http 直链」就直接返回，死链检查写在后面永远不生效（实测踩过：`play({playId:'https://...laosiji/...m3u8'})` 仍返回 `urls:1`）。把 `isDeadMedia()` 提到最前面。
6. 留 `XB_ALLOW_DEAD=1` 开关便于调试对比。

**通用教训**：
1. **「m3u8 能拉到」≠「能播」**。m3u8 是纯文本清单，媒体对象在另一个存储上，两者生命周期可以不同。判断可播性必须落到**分片**这一层。
2. **分片 403 + CloudFront AccessDenied = 对象被删**，不是签名过期（签名过期一般还是 403 但 body 是 `InvalidSignature`/`ExpiredToken`，且换签名参数能过）。看响应体区分。
3. **站点首页可能是最差的数据源**。批量导入的存量内容失效后，首页「最新更新」反而全是死链；按热度/按分类反而能拿到活的内容。写源时要实测每个入口的可用率，别默认首页最好。
4. **拦截逻辑的位置比内容重要**：放在早返回分支之后等于没写。改完必须用真实死链跑一次 `play()` 验证。

## #94 MacCMS 改版站的三个坑：分类空壳、搜索双形态、封面域整体失效

**场景**：给 `www.tutudj.cc`（图图短剧）写源。站点是 MacCMS 改版（shoutu 主题），纯 SSR。

### 坑 1：分类筛选是空壳，各分类返回同一批内容

`/type/1.html`（全部）、`/type/21.html`（犯罪）、`/type/22.html`（奇幻）、`/type/6.html`（动作）、`/type/9.html`（恐怖）——**返回的 30 条 video id 完全相同**，id 集合 md5 一致（`73f46f8f90be`）。`/show/{tid}--------{p}---.html` 同样如此。

页面差异只有三处：`<title>`、`<div class="box_title">` 的文字、分页链接里的 typeId。type21 的 box_title 是空的、title 退化成「-图图短剧」——**这是「该分类没有专属内容」的信号**。

**判据**：不要只看「分类链接能不能打开」，要**比对不同分类的 id 集合 md5**。相同就是空壳。

**修法**：
1. 统一拉 `/type/1.html` + `/show/1--------{p}---.html` 全量（663 页）
2. 按 CATEGORIES 里的关键词在**片名**上本地过滤
3. **关键词一个都没命中时退回未过滤列表**（否则分类页空白，比不做还差）
4. 一次翻多页扩大候选池（单页 30 条命中率极低，脚本默认翻 4 页）

**连带坑**：详情页的分类字段恒为「短剧」，与 type 页的分类名不一致 → 只能靠片名关键词，匹配率天然有限。

### 坑 2：站内搜索有两种互补形态，只用一种必然搜不到

| 形态 | URL | 搜什么 | 实测 |
|---|---|---|---|
| 片名 | `/search/{kw}-------------.html`（13 横线） | 剧名 | 「仙人」9 条、「战狼」5 条、「仙人抚我顶」2 条 |
| 演员 | `/search/-{kw}------------.html`（前导横线 + 12 横线） | 主演 | 「李家豪」5 条、「徐一礼」1 条、「王」9 条 |

**同一关键词在两种形态下结果完全不重叠**（片名形态搜「李家豪」= 0，演员形态搜「仙人」= 0）。首页搜索框给的是片名形态，详情页主角链接给的是演员形态——两者都要试。

**分页格式也不同**：片名形态 `/search/{kw}----------{page}---.html`（p1=9 p2=3 p3=0），演员形态 `/search/-{kw}---------{page}---.html`（p1=5 p2=0）。

**修法**：两个形态都请求 → 合并 → 按 vod_id 去重。

### 坑 3：封面域整体失效，但同路径换域可取

`data-original` 里的 `fffgood.com` 已整体挂掉（curl 000，两个 IP `162.209.128.126` / `23.225.140.69` 都不通），**占列表封面约 90%**（首页 18/21，type 页 29/30）。而 `pic.feifeixiang.com` 下的同路径文件抽样 **10/10 全部 200**（17.5KB–2.7MB image/jpeg）。

**修法**：`mapCoverHost()` 做域名映射，映射后内联成 data URI。

### 其它实测要点
- 封面真图在 `img[data-original]`，`img[src]` 是 `load.png` 占位图
- 播放地址在播放页 `#play-box[data-play]`，`index.m3u8` 是**清晰度索引**（`#EXT-X-STREAM-INF` + 相对路径 `2000k/hls/mixed.m3u8` 二级清单），二级清单里的 `.ts` 分片实测 200 可播（约 300KB–1.1MB/片）。标准 HLS 客户端会相对 index.m3u8 所在目录解析，**不需要脚本展开**
- 详情页 `section.video_list` 列出**全部分集**（13 / 80 / 115 / 120 集），单播放源 sid 恒为 1
- `/label/boy.html`、`/label/girl.html`、`/label/hot.html`、`/index.php/vod/type/id/1.html`、`/api/index.php` 全是空壳或 404

### 一个低级但致命的 bug
```js
const status = '';
$('.detail-info dl').each(() => { status = text(...); });  // ❌ Assignment to constant variable
```
`const` 声明后二次赋值 → 抛 `Assignment to constant variable` → **整个 detail() 失败**（详情页空白、播放按钮不出现），但错误只写进日志，很容易被忽略。**写完跑一次 detail 测试**，别只测列表。

**通用教训**：
1. **分类页返回 200 不等于分类生效**。比对不同分类的 id 集合 md5 才算验证过。
2. **搜索要覆盖多种 URL 形态**。MacCMS 系常见「片名形态」和「演员形态」两种，只用一种必然漏。
3. **图片域挂了先试同源兄弟域**：同路径换 host 往往能通。
4. **过滤到空时必须退回原列表**，宁可分类不精确，也不能让用户看到空白页。
5. `const` 局部变量在闭包里被赋值 = 整个方法静默失效。第一条日志不是 PASS 时，去看 stderr。

---

## #95 宿主日志刷屏 / 封面 base64 体积失控 / 详情「主角」字段两种形态（图图短剧 v1.0.2）

承接 #94（图图短剧 v1.0.1）。用户贴宿主日志后发现三个问题，都不是「功能坏了」，但都会拖垮体验或误导排查。

### 坑 1：同一个失效域名，每个封面打一行日志 → 30 条列表刷 29 行

`mapCoverHost()` 对每个 URL 都打一次「封面域已失效」，30 条卡片就是 29 行同样的日志，宿主日志面板被淹没，真正有用的信息（比如 detail 的 eps 数）被埋掉。

**修法**：`mappedHostNotice = new Set()` 做一次性提示，每个失效域名只打第一行。**同理，任何「按条目的告警」都要先问：条目数会不会很多？** 会的话改成计数 + 收尾汇总一行。

### 坑 2：封面 base64 内联把宿主响应 JSON 撑到 13MB

映射域名后图片能取了，于是脚本把每张图内联成 `data:image/jpeg;base64,...`。但本站**原图就是大图**：首页 29 张合计 10MB，单张 12KB–1.5MB，base64 后 ×4/3 = **13MB**，全部塞进宿主响应 JSON。

**修法**：加单张体积上限 `COVER_MAX_BYTES`（默认 200KB），超限就用映射后的**直链**（该域可直连，宿主/播放器能正常取图），并把超限数量与字节数汇总成一行日志。

体积对照（同一批首页封面）：
| 上限 | 超限张数 | 内联 base64 体积 |
|---|---|---|
| 200KB | 21 | 0.8MB ✅ |
| 300KB | 18 | 1.5MB |
| 500KB | 5 | 8.1MB ❌ |
| 不限 | 0 | 13.3MB ❌ |

**通用教训**：内联封面（base64/data URI）**必须设单张上限**。图床的「缩略图」路径未必存在（实测 `-small.jpg` / `_small.jpg` / `sm/` 全 404），所以上限比找小图更可靠。上限值用「内联合计体积 ≤ 1~2MB」反推。

### 坑 3：详情「主角」字段有两种形态，`actors=0` 看着像解析失败

```html
<!-- 有演员 -->
<dd class="txt-ov"><a href="/search/-徐宇轩------------.html">徐宇轩</a>&nbsp;<a ...>郭俊歌</a></dd>
<!-- 没录入 -->
<dd class="txt-ov">未录入</dd>
```

只取 `dd a` 的话，遇到「未录入」那部剧 actors 恒为 0，日志里像解析器坏了，其实只是站点没填数据。

**修法**：先取 `a` 标签；为空时再取 `dd` 纯文本按分隔符切分，并显式排除「未录入 / 未知」等占位词。同时补上 `vod_actor` 字段输出（之前只写进了 `vod_content` 文本），日志里区分「未录入」和「解析失败」。

### 附：GitHub 直连中断时的 API 推送兜底

`git push` 连续失败（GnuTLS recv error -110 / Operation too slow）时，**GitHub REST API 依然通**。用 git data API 绕过 git 协议：
1. `POST /git/blobs`（base64 内容）→ blob sha
2. `GET /git/refs/heads/main` → base commit；`GET /git/commits/{sha}` → base tree
3. `POST /git/trees`（base_tree + 新 blob）→ new tree
4. `POST /git/commits`（message + tree + parents）→ commit sha
5. `PATCH /git/refs/heads/main`（sha, force=false）→ 更新分支

推送后用 `GET /contents/{path}?ref=main` 取回内容对比本地 sha256 确认字节一致，再 `git fetch` + `git reset --hard` 对齐本地。注意：**本地 commit sha 与 API 生成的 sha 会不同**（commit 元数据里的时间戳/格式差异），要用「文件内容 hash」而不是 commit sha 来判定一致性。

## #96 播放加载不出来：m3u8 直链 200 可播 ≠ 播放器能播——master 清单要在脚本侧解析成 media 清单（图图短剧 v1.0.3）

**现象**：play() 返回 m3u8 直链，curl 实测 200、分片 200、H.264+AAC、任何 UA/Referer 都不拦，但宿主里就是「视频加载不出来」。

**根因**：`data-play` 给的是 `index.m3u8` —— 这是 **master 清单**（`#EXT-X-STREAM-INF` 指向 `2000k/hls/mixed.m3u8`，子 URI 是**相对路径**，清单里没有 `#EXTINF`）。只认 media 清单（看到没有分片就判加载失败）或不做相对 URI 解析的播放器，直接吃 master 就转圈/报错。curl 能取 ≠ 播放器能解析。

**修法**：脚本侧解析 master → media 再返回：

```js
function pickBestVariant(body) { /* 逐行找 #EXT-X-STREAM-INF，取 BANDWIDTH 最高的变体 URI */ }
async function resolveMediaUrl(url) {
  // .m3u8 才处理；fetchHtml 取清单（带 2 次重试，ffzy 系 CDN 偶发 RST）
  // 含 #EXT-X-STREAM-INF → absUrl(variant.uri, url)  // 相对路径按清单目录解析
  // 不含 → 本来就是 media 清单，原样返回；失败 → 保留原地址优雅回退
}
```

play() 的所有返回点统一过 `resolveMediaUrl`，返回带 `#EXTINF` 的二级清单（`…/2000k/hls/mixed.m3u8`）。

**判定流程**（一小时定位）：
1. `cat` 看 m3u8 全文——发现是 master（`#EXT-X-STREAM-INF` + 相对子 URI + 无 `#EXTINF`）；
2. 解析 TS 分片的 PMT `stream_type`（0x1b=H.264、0x0f=AAC）排除编解码不兼容；
3. 各 Referer/UA 组合 curl 分片全 200，排除 CDN 拦截；
4. 对比同宿主**能播**的源（黑料网）的返回形态一致（`urls[]/parse:0/danmaku:''`），排除响应格式问题——剩下的差异只有「master vs media 清单」。

**附：CDN 侧不可达时脚本无解，但要把事实告诉用户**：ffzy 系 `vip.ffzy-playN.com` 内容**无跨主机镜像**（play1~9 对 play10 的内容全 404），play10（line5.fffcdn.com）从部分出口整段 RST/TLS 握手即断（openssl `write:errno=104`、Chrome TLS 指纹同样 RST → 不是 JA3 拦截；allorigins 美国出口拿到 403 → 是按 IP 拦）。这类取不到清单时保留原地址回退 + 日志明示 `play 清单解析失败，保留原地址: …`，用户能看出是 CDN/网络问题而不是脚本问题。

## #97 302 跳转型 embed 变成 200 直返 m3u8——只认 location 的脚本会让 ExoPlayer 报 BAD_HTTP_STATUS（桃子影视 v1.0.6）

用户报「桃子影视加载失败 ExoPlayer 播放失败 `[ERROR_CODE_IO_BAD_HTTP_STATUS]: Source error`」。

**侦察**：`detail` 正常、`play` 拿到的 playId 是 `/videov/embed/{64位hash}.m3u8`。脚本 v1.0.5 的 `resolveEmbedRedirect()` 只认 301/302/303/307/308 + location header。实测站点行为已变：

- `curl -s -D- -o /dev/null https://www.taozi007.com/videov/embed/{hash}.m3u8` → **HTTP/2 200**、`content-type: application/vnd.apple.mpegURL`、`cf-cache-status: HIT`，**没有 location**；
- body 3966 行、纯 `#EXTINF` + `https://svip.ryiplay20.com/...ts` 分片，**无 `#EXT-X-STREAM-INF`**（已是 media 清单，不是 master）；
- 分片无 Referer/任意 UA 全 200（不是防盗链）。

根因链：站点从「embed 302 跳真实 CDN」改成「embed 200 直返 media m3u8」→ 脚本 `resolved.url === targetUrl` 判 unresolved → `parse:1` 把 embed 地址交宿主嗅探 → 宿主嗅探失败 → 播放器拿到错误状态码 → BAD_HTTP_STATUS。

**修法**（两代行为都兼容）：`resolveEmbedRedirect()` 在 3xx 分支之外新增 `code===200 && /#EXTM3U/.test(body)` 分支：

1. body 含 `#EXT-X-STREAM-INF` → `pickMasterVariant()` 扫最大 `BANDWIDTH` 变体、`new URL(uri, base)` 展开，返回 `{url: variant, isPlaylist: true}`；
2. body 含 `#EXTINF` → embed 本身就是最终 media 清单，返回 `{url: embedUrl, isPlaylist: true}`；
3. `play()` 判据改为 `resolved.isPlaylist && isMediaUrl(resolved.url)` 也走 `parse:0`（不再要求 `url !== targetUrl`）。

**验证**：11/11 PASS（home/category/search/detail + play parse:0 + 直接 embed parse:0 + 空 playId 兜底）。关键日志 `play embed 直返 media 清单 parse:0`、`play resolved(playlist) parse:0`。

**教训**：跳转型短链（embed/player/redirect）的站点随时可能把 302 改成直返内容。判活不要只认 `statusCode + location`，要认 `statusCode + content-type/body 形态`；同一个 URL 既是「入口」又是「最终资源」是合法形态，别用 `url !== targetUrl` 当成功条件。master/media 都可能在 embed 后面，要能各按其形态处理。

## #98 同一后端的域名别名（m./www.）适配——克隆源 + 独立环境变量前缀，凭据按域名绑定不能共用

用户要求「https://m.xgshort.com/ 为这个站点适配脚本」。

**侦察**：m.xgshort.com 裸 GET 403（CF `Sorry, you have been blocked`，5658B）。用 `http://api.allorigins.win/raw?url=<encoded>` 代理打 `/api/home/gethomemodules?channeid=1` → 200 / 43621B / `{code:200,data.list:[4 模块]}`，与 www.xgshort.com 完全同构同长度。结论：m 域是 www 同一 Express 后端的**域名别名**，API/字段/播放链路完全一致，同样挂 CF 盾需 Bearer token + cf_clearance。allorigins 约 3/10 成功率（前两次 522/520，第三次成功），探测要重试。

**适配决策**：不写新逻辑，克隆 `短剧/西瓜短剧.js`（v1.2.9，1024 行）为 `短剧/西瓜短剧M.js` v1.0.0，改造点：
1. 环境变量前缀整体 `XGSHORT_` → `XGSHORTM_`（两版可同时加载不冲突）；
2. 默认 HOST 改 `https://m.xgshort.com`，HOST_LIST 自动变 [m, www]（m 优先、www 兜底）；
3. 日志前缀 `[西瓜短剧M]`、@name/@version/@downloadURL/@description 同步；
4. FlareSolverr session 默认 `xgshortm`。

**关键点**：`cf_clearance` 按域名绑定，m 域必须让用户用 `XGSHORTM_TOKEN`/`XGSHORTM_COOKIE` 单独配置从 m 域浏览器抓的值，不能沿用 www 的凭据——这是为什么做独立源而不是在 www 源里加个 m 域开关。

**验证**：复用 e2e 模板（本地 HTTP server 模拟 API）15/15 PASS；仓库 `node tests/lxyy-spider.test.js` 12/12 PASS；`node --check` 通过；真网 allorigins 确认 m 域 API code=200/4 模块。

**推送踩坑**：`git push https://<token>@github.com/...` 连续超时（exit 124，无输出），本地 push API 引用不更新（老问题）。最终用 **GitHub Contents API PUT** 直接上传单文件成功（`/repos/{owner}/{repo}/contents/{path}`，base64 content + message + branch），绕过 git 传输；随后 `git fetch + reset --hard FETCH_HEAD` 同步本地，stash pop 恢复无关改动。教训：git push 反复超时时，新增/修改单文件可直接走 Contents API，稳且快。

## #99 用户报「封面获取不到」但脚本侧取图全 200——根因在客户端二次取图，解法是 base64 内联（麻豆社 v1.2.4）

用户：「麻豆社.js 不能获取主页封面」。

**先证伪脚本侧**：直接跑 home() 拿到 20 条封面 URL，curl 逐张访问全 200（原图 130-280KB、缩略图 -240x180 30-65KB，无 Referer 也 200）。**脚本解析没问题**——客户端/宿主出口取不到 madou.club 图床才是根因（跟 91porna 加密封面、图图 fffgood 死域是同一类"图床客户端不可达"问题，但这里图床对脚本可达、只对客户端不可达）。

**修法（抄图图短剧 v1.0.2 的封面内联方案）**：
1. `resolveCoverInline(url)`：用原生 https（带 UA+Referer+Accept image、跟随 ≤3 跳 3xx、12s 超时）把图取成 Buffer，魔数嗅探 MIME（JPEG/PNG/GIF/WEBP），单张 ≤ `COVER_MAX_BYTES`(env，默认200KB) 则内联 `data:${mime};base64,${...}`；超限或失败退回直链。
2. `upgradeCoverList(list)` 并发 COVER_CONC(env 默认4) 批量内联；home/category/search/detail 四处接入；`coverStatLine()` 收尾汇总一行（"封面内联20张(0.9MB)/退回0"），不按条刷屏。
3. 环境变量 `MADOU_COVER_INLINE=0` 可关、`MADOU_COVER_MAX`/`MADOU_COVER_CONC` 可调。
4. 顺带修日志：原来 logI/logE 只写 stderr，宿主面板看不到——新增 `_log(level,msg)` 双写 stderr + `OmniBox.log(level, ...)`（fire-and-forget + catch），全部日志函数改调它。

**关键决策**：不加"内联合计 ≤1-2MB"的总预算上限。因为退回直链 = 客户端又取不到图（正是本次根因）；category 100 张缩略图内联 3.5MB（35KB/张、站点无更小变体）可接受——图图短剧的问题是 13MB **原图**内联，两者性质不同。只有"客户端能取到图、只是被风控拦"的场景才适合退回直链。

**验证**：12/12 PASS（home/category/search/detail 四方法 + 封面全内联 + 日志双写 + stdout 单行合法 JSON 无污染）；stdout 1.3MB 单行 JSON 进宿主正常。⚠️ 仓库 tests/ffzy/hlzy/kkys 三个测试断言陈旧版本（2.0.0/2.0.0/1.0.0，实际 2.1.1/已删/1.0.7），在 HEAD 上本就失败，与本次改动无关，不必修。

## #100 「封面有了但模糊」——列表卡片用缩略图、详情用原图，内联要取原图（麻豆社 v1.2.5）

用户先报「麻豆社.js 不能获取主页封面」（v1.2.4 用 base64 内联解决），再报「封面有了但是模糊，不透」「详情页的封面很高清，主页能使用详情页中的封面吗？」。

**侦察**：关掉内联拿原始 URL 对比——
- 列表卡片 `vod_pic` = `https://madou.club/covers/2025/10/xxx-240x180.jpg` → 240×180 / 31KB（糊）。
- 详情页封面 = `upgradeCover()` 去掉 `-240x180` 后缀 → `https://madou.club/covers/2025/10/xxx.jpg` → **1500×843 / 135KB**（高清），且首页第一条去后缀后 URL 与详情封面**完全相同**。
- 站点其他变体（-480x270/-800x450 等）全 404，只有 `-240x180` 和原图两种尺寸。
- 部分片源原图本身只有 700×394（素材如此，不是脚本问题）。

**修法**：`resolveCoverInline(url)` 改为**候选列表**——先请求 `upgradeCover(u)`（原图）并内联，只有原图取不到/超 `COVER_MAX_BYTES` 才回退请求原输入（缩略图），再失败才退回直链。`COVER_MAX` 从 200KB 提到 600KB（原图最大 559KB，200KB 会把大原图误判超限而退回缩略图 → 仍糊）。home/category/search/detail 四处无需改动（都走同一个 resolveCoverInline）。

**验证技巧**：JPEG 分辨率断言会误报（站点部分原图 700×394），改用**字节 sha256 对照**——取首页第一条内联 base64 的 sha256 与详情页内联的 sha256，一致（d1e812430b77...）即证明「主页用的是详情页同款原图」。体积佐证：首页内联 0.9MB→4.5MB、category 3.5MB→9.8MB。

**教训**：base64 内联只解决「取不到图」，不解决「图本身是缩略图」——内联前要先看列表给的 URL 是不是 `-WxH` 缩略图，是就先升原图再内联。改内联上限时先看原图实际体积分布，别沿用上一版的低上限。

## #101 图床域名更换导致封面不显示——AES 密文识别不能只认旧域名，魔数判定要覆盖所有实际变体（爱交网 v1.1.2）

用户报「爱交网.js 不显示封面」。

**根因（两层）**：
1. `isEncryptedCover()` 硬编码只认旧图床域名 `qnlycc.cn`，而站点 2026-12-14 实测已换成 `new2.hfdqcn.cn`（webp 变体）/ `pic.hfdqcn.cn`（原图）。新域名被判成"明文图床直连" → 客户端拿到 binary/octet-stream 密文当图片 → 封面空。真网验证：curl 两域均 HTTP 200 / 14KB~120KB / content-type binary/octet-stream，字节魔数非 JPEG/PNG/WEBP，`crypto.createDecipheriv('aes-128-cbc', KEY='f5d965df75336270', IV='97b60394abc2fbe1')` 解密后 pic→PNG(89504e47)、new2→**GIF89a**(47494638)——KEY/IV 没变，是域名识别漏了。
2. `decryptAesImage()` 只认 JPEG/PNG/WEBP 三种魔数，new2 的 .webp 变体解密后实际是 GIF（文件名后缀 .webp 与真实格式不符），漏判 → 就算识别成密文也会丢弃。

**修法**：
- `isEncryptedCover()` 改成 `/(qnlycc|hfdqcn)\.cn/i.test(u) || /\/(?:upload-images|upload)\//i.test(u)`——已知域名 + 通用 `/upload.../` 路径双判据，域名再换也能自适应；`resolveCover()` 取回字节后本来就会先判明文魔数，明文图仍直连，不会误伤。
- `decryptAesImage()` 补 GIF 魔数 `out.slice(0,4).toString()==='GIF8'` → `data:image/gif;base64,...`。
- 头注释/@description/封面包注释里的图床域名同步更新，避免误导。

**验证**：真网 stub（axios stub + tt 的 omnibox_sdk/spider_runner）跑 home/category/search/detail——home 60/60 封面全内联（jpeg）、category 24/24、search 23/24、detail 内联，10/10 PASS；`node --check` 通过；commit 1a1ed21 推送远端 API 确认。

**教训**：AES 加密图床换域名是常态，"域名白名单"式加密识别必漏；优先用"URL 路径特征 + 取回字节魔数兜底"的自适应判据。解密后的真实图片格式未必与文件后缀一致（.webp 变体解密后是 GIF），魔数判定要按实际出现的格式补全，别信后缀。

## #102 列表封面比详情页模糊——卡片缩略图与详情高清图是两张不同文件，要按 id 反查详情取高清（爱交网 v1.2.0）

用户报「和麻豆社一样，详情页高清、主页模糊」。麻豆社是同图不同尺寸（去 `-240x180` 后缀即原图），这次不一样。

**侦察**：
- 首页卡片 `data-fallback-src` 解密后 **320×180**；详情页 `data-poster_url` 解密后 **1672×941**。
- 两者**文件名不同**（卡片 `...251577.jpeg`、详情 `...4823005.jpeg`），不是同图去后缀能得到的。
- 首页 HTML 里没有内嵌高清 poster（无 `__NUXT__`/`__INITIAL_STATE__`，72 张卡片对应 72 个不同文件名，没有高清 URL）。
- 结论：只能按卡片 slug 逐条请求 `/watch/{slug}/` 取 `data-poster_url`，再覆盖卡片缩略图并内联。

**修法**（`fillCovers`）：
- 新增 `fetchHdPoster(slug)`：`fetchText('/watch/{slug}/')` → 正则 `data-poster_url="([^"]+)"` → absUrl；`posterCache` 按 slug 缓存（'' 表示失败，避免重复请求）。
- `fillCovers(list)` 每张先 `HD_LIST_COVER` 时取高清 poster 覆盖 `vod_pic`，再 `resolveCover()` 内联。
- `AJ_HD_LIST_COVER=0` 可关闭高清化退回缩略图；`AJ_HD_COVER_CONC`（默认 8，范围 2-10）控制并发。
- `resolveCover()` 加 1 次重试（图床偶发抖动，实测内联率 55/60→60/60），HTTP client timeout 8s→10s。
- 封面域名识别沿用 #101 的 `isEncryptedCover()` 自适应判据。

**验证**：真网 stub 跑 home/category——首页 60/60 全内联、抽样分辨率 640×360/1280×720（不再是 320×180）、无原始密文 URL 残留；category 24/24 首张 640×360；耗时 home 32s→12s（重试+并发优化）。高清专项 8/8、旧回归 10/10、stdout 单行合法 JSON。commit bcf0091 推送，API 确认远端版本 1.2.0。

**教训**：「列表模糊、详情高清」有两种根因——①同图不同尺寸（麻豆社：改 URL 去后缀即可，零额外请求）；②两张不同文件（爱交网：必须按 id 反查详情，N 次额外请求）。先用「首页卡片 URL 与详情 poster URL 的文件名是否相同」分辨，别直接套用麻豆社方案。高清化按 slug 并发取详情时务必加缓存 + 失败占位，否则翻页会重复打详情页。

## #103 base32 混淆壳站：内容在 loading({json}) 里，播放链是反转+base64+decodeURIComponent（爱妃视频 v1.0.0）

站点 https://sttjg.com/ 是「爱妃视频」的壳站：所有页面返回同一骨架 HTML，真正内容在 `<script>loading({...JSON...});</script>` 里，无浏览器 UA 直接 502、带 UA 才 200（同站不同 UA 分流，先试 UA 再下结论）。

**混淆**：`site.name/title`、`type.list[].name`、`word[]`、`data.list[].name`、`data.play.name` 都是 base32 混淆，还原方式直接抄官方 `loading.min.js`：
```js
String(s).replace(/([A-z\d]+)-?/g, (m,t) => String.fromCodePoint(parseInt(t,32)))
```
只对文本字段解码；id、URL、`sort`、`paging` 不能套用（数字会被错误还原）。

**路由**（从 loading.min.js 的 `i={type:"/type/",search:"/search/",play:"/play/"}` 读出）：
- 首页 `/`，`data=[{id,name,list:[8]},...]`（每分类 8 条）
- 分类 `/type/{tid}.html`、分页 `/type/{tid}-{page}.html`、排序 `/type/{sort}/{tid}.html`（sort=time|day|week|month|hits，time 无路径段），`data={id,name,list:[16],paging:{page,count},sort}`
- 搜索 `/search/{encodeURIComponent(kw)}.html`、分页 `/search/{kw}-{page}.html`
- 详情/播放 `/video/{id}.html` 与 `/play/{id}.html` 等价，`data.play={id,name,url}`

**播放**：`data.play.url` 是混淆串，官方 default.min.js 用 `decodeURIComponent(atob(e.split("").reverse().join("")))`；Node 用 `Buffer.from(rev,'base64').toString('binary')` 等价。实测解出 `https://api-pstatp.com/naixx/20260515/WKGPLuDP/index.m3u8`（AES-128 HLS，key 在 vostrely.com），HTTP 200 可播。

**封面**：详情页没有封面字段，但封面与播放地址共享 `{日期}/{hash}` 路径：播放 `api-pstatp.com/naixx/20260515/WKGPLuDP/index.m3u8` ↔ 封面 `guzwiayz.com/20260515/WKGPLuDP/1.jpg`（实测 200/300KB）。推荐项 `data.list[].src` 提供图床 host，按 `/\/\d{8}\/([A-Za-z0-9]+)\//` 从播放地址提路径拼封面，比反查搜索省请求。

**教训**：遇到 `loading(` 壳站先抓 `/template/.../loading.min.js` 与 `default.min.js` 读路由/解码函数，不要猜路由；站点 `<script src="/addr/show.js">` 里的 links/big/small 全是站外广告，与内容源无关不要读。

## #104 Jina Reader 匿名请求 + html 输出会被强制走 curl 引擎（不执行 JS）→ 拿回的是 Cloudflare 挑战页且 HTTP 200（WhosTV v2.2.0）

**现象**：宿主日志只报 `reader 通道失败 HTTP 200`，列表/分类全空，函数静默返回空结果被判「方法执行成功」。

**根因**（读 jina-ai/reader 源码 `src/api/crawler.ts`）：
- 匿名用户（无 API key）且 `respondWith` 含 `html` 时，服务端 `crawlerOptions.engine ??= ENGINE_TYPE.CURL`——**不执行 JS**。
- 于是 `https://r.jina.ai/https://whos.tv/videos` 带 `X-Return-Format: html` 返回 200，但正文就是站点原始 HTML（Cloudflare 挑战页），脚本 `isChallenge(body)` 判失败 → 日志只显示状态码 200，没有正文片段，极难定位。
- 即使显式 `X-Engine: browser`，匿名请求也被 `crawlerOptions.proxy='none'` 固定；需要代理/高配额就配 `WHOSTV_READER_KEY`（`Authorization: Bearer <JINA_KEY>`）。

**修法（WhosTV v2.2.0）**：
1. Reader 请求头固定：`X-Respond-With: html` + `X-Return-Format: html` + `X-Engine: browser`（可用 `WHOSTV_READER_ENGINE` 覆盖）；可选 `Authorization: Bearer ${WHOSTV_READER_KEY || JINA_API_KEY}`。
2. 200 但正文为空/仍是挑战页时，补一次 `X-No-Cache: true` 重抓（Jina 可能缓存了旧的挑战结果）；429/451 等非 200 不重试，直接交给下一通道。
3. 失败日志带 `status / len / content-type / preview(120字符)`，不再只报 `HTTP 200`。
4. 可选 FlareSolverr 兜底（`WHOSTV_FLARESOLVERR_URL` 有值才启用）：POST `{cmd:"request.get", url, maxTimeout, session}`，直接取 `solution.response` 整页（不是只拿 cookie 自建请求）；校验 `status==="ok"` 且正文非挑战页。
5. `isChallenge` 扩展为 `looksLikeChallenge`：补 `/Attention Required|Sorry, you have been blocked|Verify you are human/i`。

**教训**：
- 遇到「reader 返回 200 但解析出 0 条」，先打印 `body.slice(0,120)` 与 content-type，判断是不是挑战页/错误页；不要只凭状态码当成功。
- 「third-party reader 返回的 HTML 一定过了 JS 挑战」是错误假设——匿名 + html 默认走 curl；要浏览器渲染必须显式 `X-Engine: browser`，且匿名无代理。
- 多通道回退顺序：直连 → reader → FlareSolverr（可选）；每层都做 looksLikeChallenge 判定，避免把挑战页当数据解析。

## #105 封面不显示：旧图床返 200 空 body + JSON-LD 改 @graph 结构导致列表解析 0 条（91探花 v1.0.4）

**现象**：「91探花封面不显示」，列表有数据但 vod_pic 全是 `https://911tanhua.com/`（空）。

**两个根因叠在一起**（只修图床不够）：

1. **JSON-LD 结构变了**：原来 `{ mainEntity: { itemListElement: [...] } }` 顶层直挂，现在变成
   `{ "@graph": [ Organization, WebSite, BreadcrumbList, CollectionPage{ mainEntity: { "@type":"ItemList", itemListElement:[ { item:{ VideoObject... } } ] } } ] }`。
   旧 `parseJsonLd` 只查顶层 `data.mainEntity.itemListElement` → 判空 → 回落 `parseHtmlFallback`（正则抓卡片，`src=` 取到空 → `absUrl('')` 返回站点根 `https://911tanhua.com/`），所以「列表 24 条、封面全是根域名」。
   修法：解析每个 ld+json 块后深度遍历递归 `object/array`，凡遇到 `Array.isArray(o.itemListElement)` 就收集（同时收集 `@type==='ListItem' && o.item`），再按 `/watch/{id}/` 去重。
   教训：**封面全空先看 vod_pic 是不是等于 BASE 根**——那是 `absUrl('')` 的痕迹，说明走到了 HTML 兜底解析，该查 JSON-LD 解析是否 0 条，而不是只盯图床。

2. **图床全换**：`expose.eisees.com` 现在返回 HTTP 200 + `content-type: text/plain` + `content-length: 0`（空 body，CF，无论带不带 auth/Referer）；旧 `new2.qnlycc.cn` / `pic.qnlycc.cn` https 超时（43.141.52.49）、http 404。前几版脚本只认 `expose.eisees.com` 正则 → 换域名后完全失效。
   站点页面里已改用新图床，同路径（去掉 `?auth`）在 `pic.hfdqcn.cn` / `new2.hfdqcn.cn` 均为 200、AES-128-CBC（同 key `f5d965df75336270` / iv `97b60394abc2fbe1`）加密。实测 10/10 解密为 JPEG（magic ffd8）；`new2.hfdqcn.cn/...jpeg.webp` 解出来是 RIFF WEBP（压缩版）；`pic.hfdqcn.cn/...jpeg.webp` 返回 200 但 0 字节（不能试，或直接当失败跳过）。
   修法：**别按域名白名单匹配**，改成 `new URL(url).pathname`（去 query + 去尾部 `.webp`）统一抽路径，再对多个图床主机依次拼 `路径` 与 `路径.webp`：`COVER_HOSTS`（默认 `https://pic.hfdqcn.cn,https://new2.hfdqcn.cn`，env `TANHUA_COVER_HOSTS` 覆盖）。
   另外 CDN 偶发连接重置（10 张里 1 张首次 000、重试即成功）→ 每个候选重试 1 次（`COVER_RETRY=2`）。

**日志**：逐条 `[cover] 命中` 太吵，改成收尾一行 `封面 内联 x/y`，失败按主机计数 `失败(host:n)`；内联率 ≤50% 再额外 warn 一行提示检查图床/代理。**注意 `COVER_HOSTS.join('/')` 会把 https:// 拼坏，用空格 join。**

**验证**：真网 home 24/24 内联、category 24/24、search 24/24、detail 内联、play 取到 m3u8；只留 `new2.hfdqcn.cn` 也 24/24；故意配死主机时优雅回退原 URL 且 fail 日志正确。commit `6493be3` 推送，API 确认远端最新 `6493be3781`。

**附**：本地测试桩的 `axios` 是极简 stub（同一目录 /tmp/tt_test 等自建）——POST 时 `if(config.data) req.write(config.data)` 直接写 object 会报 `The "chunk" argument must be of type string...`，这不是脚本 bug；要用真实 axios（`/tmp/hongguo-web/server/node_modules/axios` 1.13.6 + 补依赖）测。

## #106 列表模糊详情清晰：列表与详情是「两套不同文件」，必须按 id 反查；高清图再压 webp 控体积（91探花 v1.0.6）

**现象**：「详情页高清主页模糊」（91探花）。列表卡片 320×180 糊，进详情页封面很清晰。

**判定根因归属（沿用 #102 的分辨法）**：比较列表 URL 与详情 poster 的文件名/目录。
- 麻豆社：同一张图不同尺寸后缀（`-240x180`），**去后缀即得原图，零额外请求**。
- 爱交网：两张不同文件，必须按 id 反查详情页。
- 91探花：同样是两张不同文件——列表 `expose.eisees.com/upload_01/upload/...`（解密后 320×180），详情 `pic.hfdqcn.cn/upload_01/xiao/...`（解密后 690×400 ~ 2304×4096）。列表 HTML 里**完全没有** `xiao` 路径、没有 srcset、没有内嵌高清 poster → 只能反查。用 `detailUrl.includes('/xiao/')`、或直接 diff 两个 URL 的 basename 就能判。

**实现（v1.0.5→v1.0.6）**：
1. `pickDetailPic(html)`：深度遍历所有 ld+json 找 `@type === 'VideoObject'`，`Array.isArray(o.thumbnailUrl) ? o.thumbnailUrl[0] : o.thumbnailUrl`（**站点已把 thumbnailUrl 改成数组**，不兼容就会拿到数组对象、`String(arr)` 变逗号串）；回落 `<video[^>]*poster="([^"]+)"`。
2. `fetchHdCover(id)`：`fetchHtml('/watch/{id}/')` → pickDetailPic；`hdCoverCache` 存 `{t,url}`，TTL 10 分钟，**失败也缓存空串**，否则翻页/多分类会反复打同一批详情页。
3. `fillHdCovers(list)`：游标式并发（`cursor++` 抢任务，`HD_COVER_CONC` 默认 6、上限 10），成功才覆盖 `vod_pic`，失败保留缩略图；收尾一行 `高清封面 替换 x/y`。放在 `loadList()` 去重之后、`resolveCovers()` 之前。
4. `detail()` 里同样要兼容数组：`const ldThumb = ld && (Array.isArray(ld.thumbnailUrl) ? ld.thumbnailUrl[0] : ld.thumbnailUrl)`。

**新问题：JSON 体积爆炸**。高清原图 base64 内联后，24 条列表：home 4.08MB、`category cat:tanhua-shipin` **13.29MB**（单张最大 1681KB）。宿主/客户端会卡。
- 该死路都试过：`?x-oss-process=` / `?x-bce-process=image/resize` / `?w=` / `?resize=` 全部返回**原始字节**（图床不做缩放）；`upload_01/small|thumb|mid|cover` 路径全 200 空 body。
- **解法：同站点的 `.webp` 变体**。`new2.hfdqcn.cn/<路径>.webp` → 200，解密后是 VP8 WEBP，**分辨率与原图完全一致**（实测 `2026060110345624034.png` 原 PNG 1721467B / 1280×718 → webp 136238B / 1280×718）。注意 `pic.hfdqcn.cn` 的 `.webp` 返 200 但 0 字节 —— **只有部分图床主机提供 webp**。
- 实现：`COVER_PREFER_WEBP = process.env.TANHUA_COVER_WEBP !== '0'`（默认开）；`coverCandidates()` 里 webp 候选排前面，且**按 `COVER_HOSTS.slice().reverse()` 顺序生成**（让真正提供 webp 的 new2 先试，少打一次空响应），然后才是 `isHfd` 原 URL 与各主机原图，`slice(0, 8)`。
- 效果：home 4.08MB→3.48MB、`cat:tanhua-shipin` 13.29MB→3.75MB、search 11.70MB→4.36MB，**分辨率不变**。

**耗时**：反查详情页 382–1291ms/条，并发 6 时约 2.7–4.8s；`search` 总 5.4s（反查 4.8s + 内联 0.6s）。关掉高清（`TANHUA_HD_COVER=0`）→ home 0.65MB / 1.8s，是「宁可糊也要快」的退路。

**教训**：
- 列表模糊 ≠ 一定是同图缩放。先 diff 文件名：同名只有尺寸后缀→改 URL；不同名→必须反查详情页，且**要评估 JSON 体积**（base64 内联在高清图上会放大 4/3 且不可压缩）。
- 内联高清图时优先找站点的压缩变体（`.webp`/`.avif`），同分辨率体积常能到 1/5~1/10；`.webp` 不一定所有图床主机都有，要按「谁真的有」排候选顺序。
- 「原图 + base64 内联」前，先量一次 `JSON.stringify(result).length`：>5MB 就该动手压，否则宿主日志里看不出问题、客户端直接卡死。

## #107 「标题异常」= 站点把文本 base32 混淆了，脚本原样输出（尤物视频 v1.1.0）

**现象**：宿主列表里全是 `17MH-PCP-R64-MU6-...` 这类串，标题、分类名、甚至站点名都不可读；但 `id`/`src`/`url` 正常，封面和播放都没问题。

**判定**：只看「文本字段」还是「结构字段」。壳站（sttjg.com 同款 loading 架构）只在**展示文本**上做混淆，`id`、`src`、`url`、`sort`、`paging` 都是明文 —— 一旦发现 id 能拼出可用 URL 但 name 是怪串，先怀疑文本混淆，不要怀疑抓取失败。

**还原**（与站点 `loading.min.js` 一字不差）：
```js
const B32_RE = /([A-z\d]+)-?/g;
const b32Decode = (s) => String(s).replace(B32_RE, (m, t) => String.fromCodePoint(parseInt(t, 32)));
```
每个字符被编码成 base32 数字、用 `-` 分隔：`N14-SJ9-12E6-164H` → `尤物视频`。

**坑**：直接对任意字符串跑 `replace` 会把正常 ASCII（`index`、`2026`）拆成乱码字符。必须先判形态再解码：
```js
if (!/^[A-z\d]+(-[A-z\d]+)+$/.test(src)) return src;   // 只有「分段 + 连字符」才当混淆串
```
`parseInt(t,32)` 后还要 `Number.isNaN` / `<= 0x10ffff` 双保险，越界回退原 token。

**覆盖范围要全**：`site.name`、`site.title`、`type.list[].name`、`word[]`（热搜词）、`data[].name`、`data.list[].name`、`data.play.name` —— 漏一个就在某个页面露乱码。

**验证方式**：把站点所有字符串字段批量解码一遍，统计失败数（本例 92 个字段 0 失败），再对 home/category/search/detail 四路各抽样看标题是否可读。别只测首页。

**顺带的三个站点事实**（尤物视频 u5ls.com，与爱妃视频 sttjg.com 同壳）：
1. `paging.count` 是**总页数**不是总条数：`/type/1.html` 给 count=533（533×16≈8528 条），`/type/1-534.html` 越界返 count=1/list=0。
2. 排序在路径里且**默认 time 无路径段**：`/type/{sort}/{id}-{page}.html`，sort ∈ time/day/week/month/hits。
3. 封面主机和播放主机是两个域：`api-pstatp.com/aosika/{日期}/{hash}/index.m3u8` 是播放（其上的 `1.jpg` 恒 **403**），封面在 `uqetyzxa.com/{日期}/{hash}/1.jpg`（200）。同一 `{日期}/{hash}` 路径在两个域上都有，换域名即可，别拿播放域名拼封面。`uqetyzxa.com` 上的 master→`2000kb/hls/index.m3u8`→ts/key 也全 200，可作备用播放源。

## #108 非标准 MacCMS：URL 是「N 个连字符槽位」的 positional 结构，全站 HTML 用数字实体编码，播放地址是 base64+unquote 双层（花都影视 v1.0.0）

**站点**：`https://huadu.huaduys.org/`（花都影视 / 花都资源）。路由不是标准 MacCMS —— 路径全都不带斜杠分隔：`/voddetail{id}.html`（不是 `/voddetail/{id}.html`）、`/vodplay/{id}-{sid}-{nid}.html`、`/vodshow/{slug}-{11槽位}.html`、`/vodsearch/{kw}----------{page}---.html`。

**坑 1：vodshow 的「11 槽位」是 positional 的，错一位返 200 但 0 条**。
把 slug 后面拆成 11 个空字段用 `-` 连接（= 11 个连字符）：
```js
const f = new Array(11).fill('');
f[1] = sort;    // time | hits | up（time 默认也显式出现在站内链接里）
f[4] = letter;  // A-Z，空=全部
f[7] = page;    // 第 1 页留空，第 2 页起写数字
`/vodshow/${slug}-${f.join('-')}.html`
```
- 正解：`--hits------2---`（人气 p2，40 条）；`--hits---A------`（人气+A）；`-----A------`（仅 A 列）。
- 反例：`--hits--------1---`（page 槽位偏一位）→ **HTTP 200 但 0 条**，没有任何报错，最容易当成「站点没数据」。

**踩坑法**：先抓一个**带排序+字母+分页的真实链接**（站内 `ul.nav.nav-head` 的排序 tab、`ul.stui-screen__list` 的字母行、`pagination-list` 的页码链接），把 URL 尾串按 `-` split 后看每个非空值落在第几下标，比盲目试更快。搜索是**另一套**槽位（`kw` + 10 个 `-` + page + 3 个 `-`），别复用列表模板。

**坑 2：全站中文都被数字实体编码**。`<title>&#33457;&#37117;&#24433;&#35270;</title>`，正文同样。标签名/属性名/URL 仍是纯 ASCII，`&#60;` 不出现。
→ **只对抽取出来的文本调用 decodeEntities，绝不整体 unescape 再正则**，否则 `&lt;` 会被还原成尖括号打断结构解析。
→ 顺带：分页统计里的空格是 `&nbsp;`（`共&nbsp;383&nbsp;条数据`），正则用 `\s` 匹配不到，必须先 `.replace(/&nbsp;/g,' ')` 再匹配「共 N 条 / 第 P / M 页」。

**坑 3：首页第一个列表块是站外广告**（href 指向 amazonaws 负载均衡 / 博彩站，pic-tag 写着「广告」）。必须按 `href` 前缀 `/voddetail(\d+)\.html` 过滤，否则列表里混进「开元棋牌」，并且 `absUrl('')` 会把空 href 变成站点根 URL 污染封面。

**坑 4：封面真图在 `data-original`**，`<img src>` 是 `/hdys/img/load.gif` 占位图。图床 `aa.3010.top` 直出、无防盗链。

**坑 5：播放地址 `player_data.url` 是两层加密，顺序不能反**。
```html
<script>var player_data={"encrypt":2,...,"url":"JTY4JTc0..."}</script>
```
```js
const b = Buffer.from(url, 'base64').toString('utf8'); // → %68%74%74%70%73%3A%2F%2F...
const real = decodeURIComponent(b);                    // → https://cdn.2767.org/.../index.m3u8
```
先 unquote 再 base64 **解不出来**（base64 串里没有 `%`）。稳妥写法：把 `[base64→utf8, base64→unquote, unquote, 原串]` 四种都试一遍，谁以 `http(s)://` 开头用谁，顺便支持 `//host/path` 补 `https:`。`encrypt=1` 时 url 明文直通。
`player_data` 解析用**平衡括号扫描**而不是正则抠 JSON（url 里可能有任意字符）；站点没有 `player_aaaa`。

**坑 6：强风控，连打直接 TCP reset**（curl `000` / 0 字节，DNS 正常、TLS 能握手）。不是 DNS 也不是 TLS 问题，等 30~120 秒恢复。脚本必须内置退避（`1500*i` ms）+ 5 秒级串行节奏；测试脚本每个请求之间 `sleep(4000)`，否则一整套断言会在第二个方法上全部 `socket hang up`。**别把 reset 当成脚本 bug 去改代码**。

**验证**：`/tmp/hdtest/`（stub `omnibox_sdk`/`spider_runner` + `NODE_PATH` 指向真 axios 1.13.6）。主套 20/20（home 65 条无广告混入、filters 17 分类 ×2 组、category total=383/pc=10 且 p2 首条不同、字母 A 筛出 2 条、search「少妇」306 条、detail 书名号剥离+单集、play 解出 m3u8）；专项 9/9（中文分类名、数字别名 `10`=国产精品、`3`=全部 6489 条/163 页、末页 33 条、三个不同详情、play 传完整播放页 URL、直传 m3u8 透传）。媒体链复验：m3u8 200 `application/vnd.apple.mpegurl`、`index0.ts` 200 `video/mp2t` 370924B、带/不带 Referer 都 200 → `parse: 0`。

**教训**：
- 遇到 200 但空列表，先怀疑 **URL 模板槽位错位**，而不是解析器。抓站内真实链接反推槽位最省时间。
- 「全站数字实体编码」的站点，实体解码要**只作用于文本**，不能污染 HTML 结构；`&nbsp;` 是独立陷阱，统计正则必须兼容。
- 双层编码（base64 → unquote）不要赌顺序，四种排列都试、按结果特征（`^https?://`）选，比猜可靠。
- 频繁 TCP reset 的站点要区分「风控」与「脚本错」：先手动 curl 探活，恢复后再跑回归，别在 reset 期间改代码。

---

## #109 麻豆TV（maduotv.cc）v1.0.0 —— 域名死了先找同品牌活域名；纯 SSR tp4 模板源

**场景**：用户给 `https://www.maduotv.com/` 适配脚本，该域已死（A 记录 191.218.200.82，443 TCP 可连但 TLS 握手被 reset，curl 000 / openssl errno=104；外部代理 allorigins 500、codetabs 521）。查同品牌站发现 **`https://maduotv.cc/`** 完全可用，页脚写明「海外永久地址 https://maduotv.cc」，title「麻豆tv—麻豆tv精品剧情无码大片…」。→ 直接以 maduotv.cc 为默认 HOST，环境变量 `MADUOTV_HOST` 可覆盖，并在交付说明里讲清 .com 已死。仓库已有 `影视/颜色/麻豆社.js`（madou.club）与 `麻豆视频.js`（MacCMS 模板），与本站无关，新建 `影视/采集/麻豆TV.js`。

**站点事实**：
- 自研 `tp4-*` 模板，纯 SSR HTML，**没有列表 API**（只有 `/api/ip-region`、`/api/plausible`）。
- 路由：首页 `/`（**只有 11 条 swiper 轮播**，无卡片流）、分类 `/category/cate{n}/` 与 `/category/cate{n}/{page}/`（`?page=` 无效！）、搜索 `/search/{kw}/` 与 `/search/{kw}/{page}/`、详情 `/video/{id}/`、标签 `/tag/{x}/`。cate5 只有 1 页（/2/ 显示「暂无数据」），cate6 398 页、20 条/页。
- 分类导航：`<a class="tp4-menu-item" href="/category/cate6/" aria-label="国产AV-/category/cate6/">国产AV</a>`，61 个分类（去重后）。
- 列表卡片：`<li class="tp4-section-content__item">`；**广告是 `tp4-module-ad` 类**（同城约炮/迷情春药，href 指向站外）必须过滤；卡片内 `img[data-src]` 真图、`data-cover` 是 loading.jpg 占位；`<div class="tp4-item-preview" data-plink="/xxx.m3u8">` 是**预览链不是正片**；`h3.text-truncate` 标题、`span.tp4-duration` 时长、`span.tp4-eye` 播放量、`span.tp4-tag-item span[aria-label]` 标签。
- 分页：`nav#pagination-nav ul.tp4-pagination`，页码链接 `<a class="tp4-page-link" href="...">N</a>`，**取最大数字即 pagecount**；页面不显示 total，total 按 `pagecount*20` 估算（`total` 只是估算值）。
- 首页轮播：`<a class="swiper-slide" href="/video/{id}/" aria-label="标题-id"><img data-src="{封面}" alt="标题"></a>`，用 `parseSwiper` 解析；`parseList` 在首页拿不到（首页没有 `tp4-section-content__item` 卡片）。
- **播放核心**：详情页 `<script>window.__ARCHIVE_PLAYER__ = {"rawPath":"\/video\/...m3u8","cdnLine":"https:\/\/53terg.oshaeo.com",...}</script>`；真实地址 = `cdnLine + rawPath`（前端 `App.replaceCdn(raw)` 就是把 host 换成 cdnLine）。同页 `var cdn_lines = '[{"cdnLine":"https:\/\/53terg.oshaeo.com","cdnName":"播放线路03"},{"cdnLine":"https:\/\/3terf.oshaeo.com","cdnName":"播放线路04"}]'` 是备用线路。脚本 `buildCandidates` 拼全部候选，`probeM3u8` 逐条 GET 校验 `#EXTM3U` 或 content-type 含 mpegurl，返回全部可用线路（`正片` + `备用线路N`），全失败兜底首条。实测 53terg 与 3terf 同路径均 200、内容一致；m3u8 内 `#EXT-X-KEY:METHOD=AES-128,URI="/keyhome/video.key",IV=0x...`，key 与 m3u8 同源 200/16B，ts 在 cloudfront，无 Referer 校验 → `parse=0`。
- 封面图床 `53terg.oshaeo.com/image/...` 返回 `content-type: text/base64.jpg` 但字节是 PNG，200/187KB，`access-control-allow-origin: *`，**直链可用不用内联**。
- 详情页：`h1.only-pc` 标题；`og:image` / `player.posterImg` 封面；`meta[name=description]` 简介；`.tp4-vd-tags a[aria-label]` 标签；`.tp4-topic-name` 系列（对应 /category/cateX/）；JSON-LD `datePublished` 日期；**没有时长字段、单视频单集**（正片）。详情 JSON-LD `image:[""]`、`thumbnailUrl:""` 都是空的，别从那里取图。

**坑**：
1. `fetchHtml` 返回 axios res 对象而非 `.data`，首轮 home/category/search 全空 → 调用处统一 `(await fetchHtml(x)).data`。改一处要检查所有调用点。
2. 首页无卡片流，`parseList(html)` 返回 0 条是正常的，要单独写 `parseSwiper`。
3. 广告过滤不要只靠 `tp4-module-ad` 正则首 200 字符，稳妥做法是卡片内 `<a href="/video/(\d+)/">` 匹配不到就跳过。
4. `categoryId` 兼容 `cate6` / `6` / 未知值：`pickCateId` 用 `cate(\d+)` 或 `^(\d+)$`，未知回退 `cate6`。

**验证**：`/tmp/mdtest/`（stub `omnibox_sdk`/`spider_runner`，`NODE_PATH=/tmp/mdtest:/tmp/th_test/node_modules` 用真 axios 1.13.6）。主套 **13/13**（home 61 类/11 条轮播、category cate6 20 条 pc=398 total≈7960、无广告、p2 不同、search「少妇」20 条 pc=101、detail 单条+封面+播放源、play m3u8 2 条线路 parse=0）；专项 **11/11**（数字 id 6、未知分类回退、cate5 单页 14 条 pc=1、search 翻页不同、detail/play 传完整 URL、play 直链透传、四个空/非法参数不崩）。`node --check` 通过。提交 `fb023dc` 推送成功，GitHub API 确认远端 23193B / 版本 1.0.0 / 含 `parsePlayerCfg`。

**教训**：
- 用户给的域名 TLS reset/521 时，**不要死磕**：查同品牌站 footer 的「永久地址」+ 发布页，往往能立刻拿到活域名；然后在交付里写清「原域已死，默认改 X，环境变量可覆盖」。
- 纯 SSR 站先确认**首页有没有卡片流**——很多站首页只放轮播/推荐，列表在分类页。
- 播放地址 = `cdnLine + rawPath` 这类拼装，前端 `replaceCdn` 只是换 host；脚本里把 `cdn_lines` 全部拼成候选并逐条探活，比只拼一条稳。
- 封面 `content-type: text/base64.jpg` 但实际是 PNG 的图床不用管 content-type，直链给播放器即可（浏览器按字节嗅探）。

## #110 thebjav（韩国 BJ）v1.0.0 —— WordPress 站别抓 HTML，直接吃 REST API；播放器 "hls 恒空" 是等一次 ad token 兑换

**站点**：`https://thebjav.com`（WordPress + WPST 视频主题，`<html lang="ko-KR">`，韩国 BJ 录播，65512 条）。
产物 `影视/颜色/thebjav.js` v1.0.0，提交 `f0ea5f7`，远端 29700B 已确认。

**这次的两个关键发现**

1) **WordPress REST API 全开放**，比扒 HTML 稳一个数量级：
```
/wp-json/wp/v2/posts?per_page=20&page=N&_embed=1
    → 数组 + 响应头 x-wp-total / x-wp-totalpages（免费拿总页数）
    → _embedded['wp:featuredmedia'][0].media_details.sizes 各种尺寸封面
    → _embedded['wp:term'][0..] 二维数组，扁平化后拿 category / post_tag / actors（自定义 taxonomy）
    → categories / tags / actors（id 数组）/ class_list / link
/wp-json/wp/v2/categories?per_page=100       → 全分类 id/slug/name/parent/count
/wp-json/wp/v2/posts?categories=<id>&page=N  → 分类
/wp-json/wp/v2/posts?search=<kw>&page=N      → 搜索
```
踩到的坑：**`content.rendered` 是空字符串**——播放器 iframe 不在 REST 里（主题用短代码/自定义字段渲染），
所以 detail 必须回源抓一次文章 HTML。别看到 content 空就以为站点没内容。

2) **embedorigin.cc 播放器：hls 恒为空，要用 `data.ad` 换一次**
```html
<script id="so-play" type="application/json">{"data":{...,"hls":"","ad":"<base64>",...}}</script>
```
- 第一次 GET `/e/{code}` → `hls:""`，`ad` 是 base64（解码为 `adgate|{code}|{expiry}|{nonce}`）；
- 立刻 GET `/e/{code}?ad=<encodeURIComponent(ad)>` → 同一位置 `hls` 变成真实 m3u8；
- **token 一次性/短时效**：复用返回 `{"error":"This link has expired, please reload the page"}` 且 **HTTP 仍是 200**。
  → 每次 play 都必须「新取 token + 立刻兑换」，绝不能缓存 token，也不能把 hls 当静态值缓存太久。
- 不需要 Cookie、不需要 Referer（实测不带 `-e` 也成功）。

**其余站点事实（写进脚本头注释）**
- 分类 7 个（count>0）：Korean BJ(1,65512)、Pandatv(3446,20421)、Afreecatv(3449,2047)、Korean Amateur(3705,1117)、Flextv(3447,761)、Popkontv(3448,717)、Mafiatv(3452,115)。
- 封面档位要看清真实编码：`wpst_thumb_large = -640x360.jpg` 实测 **content-type: image/webp、魔数 RIFF**（扩展名骗人）；
  `medium_large = -768x432.jpg` 才是真 JPEG(103KB)；`full = thumb_<code>.jpg` 原图 1014×570（140~220KB）。
  → 列表用 `medium_large`，详情用 `full`，别按扩展名想当然。
- **封面文件名即播放码**：`thumb_<code>.jpg` ↔ `/e/<code>`，REST 拿不到 iframe 时可用它反推兜底。
- 老域名 `embedwish.com/e/{code}` 返回 426B 的 "File is no longer available as it expired or has been deleted."（死链，HTTP 200），必须显式识别。
- 更老的文章连 iframe 都没有（`responsive-player` 空壳）→ play 只能 parse=1 交宿主嗅探。
- WP REST **orderby 白名单没有 rand**（传了 400 `rest_invalid_param`）→ "随机"= 先取总页数再随机跳页（上限 500），仍按 date 倒序。
- 分片在 `lh3.googleusercontent.com/d/<fileId>=d`（streamorigin 的 Google Drive 无限容量套路，`#EXT-X-BYTERANGE`，无 EXT-X-KEY）；
  音轨分离（`#EXT-X-MEDIA:TYPE=AUDIO`）。**大陆网络直连不通**，只能靠播放器侧代理，脚本只保证正确交付 m3u8。
- 落地域名会轮换：`s2/s3/o4/o5/o7/o10/o11.so279tk.cc`，路径里带过期时间戳。

**HTTP 层写法**：沿用零依赖原生 `https`（带重定向/超时/gzip+br 解压/12MB 上限），
`getJson` 里区分「业务 400」——不要把所有 400 都当"页码越界"，
要判 `payload.code === 'rest_post_invalid_page_number'` 或 message 含「頁碼/page number」，
否则 `orderby=rand` 这种参数错误会被吞成"空列表"（我先踩了这个，随机排序静默返回 0 条）。

**验证**：`node --check` 通过；`/tmp/tbj_test.js` 五方法全通
（home 7 分类/40 条、category id=1 → 20 条/3276 页/65512 总数、page=2 内容不同、
search "pandaclass" 20 条/846 总数/43 页、detail 封面+演员+播放码、play parse=0 拿到 master.m3u8）；
`/tmp/tbj_edge.js` 边界全过（playId 支持 纯码/article URL/embed URL/数字 id/垃圾串/空值；
分类 slug、随机页、越界页返回真实 pagecount、空关键词不崩、死片优雅 parse=1）。
批量抽样 8 条（Pandatv 第 3 页 4 条 + 搜索 bj 第 2 页 4 条）→ **详情+播放 8/8 成功**。
m3u8 三级链路实测：master 200/242B → `video/video.m3u8` 200/73696B（432 段 BYTERANGE）→ 分片因沙箱封 Google 不可测。

**教训**
- 遇到 WordPress 站，先试 `/wp-json/wp/v2/posts`。REST 拿得到标题/封面/分类/演员/总数，就不用写一堆正则在 HTML 里捞，也不会被主题改版打断。
- REST 里 `content.rendered` 空 ≠ 无播放器；播放器常在主题自定义字段，回源一次文章页最省事。
- 播放页「字段全空」的第一反应应该是**再请求一次带 token 的同一个 URL**，而不是去逆向 JS chunk。这类 "adgate" 二级兑换（streamorigin / DoodStream 系）遍地都是。
- **一次性 token 不要进缓存**，写代码时就把「取 token → 立刻用」放在同一个函数里，别拆成两个可独立缓存的小函数。
- 一次性 token 失效时返回的往往还是 **HTTP 200 + 正常页面骨架**，判失败必须看 JSON 里的 `error`/`hls` 字段，不能只看状态码。

## #111 麻豆TV v1.0.1 —— 「HTTP 466」不是站点挂了，是 CF 按出口 IP 把这一跳拦了（多通道兜底）

**触发**：用户贴 `[麻豆TV] home HTTP 466 @ https://maduotv.cc/`。同一个 URL 在本沙箱用 curl/axios
**任何 UA、任何头、http/https、HEAD/GET 全部 200**（77765B 正常首页），说明 466 与代码无关，
是**出口 IP 维度的 CDN 风控**（466 是非标准码，Cloudflare/Akamai 类边缘节点做地域/机房 IP 拦截时会用）。

**结论先行**：这种问题在脚本里永远修不掉"IP"，只能修**通道**。给三条可切换通道 + 明确诊断即可。

**v1.0.1 改动（228 增 / 20 删）**
1. `fetchHtml` 从"单 URL 单 UA 重试"改成通道链：
   - ① 直连：`hostVariants()`（`HOST_ACTIVE` / `HOST` / 自定义 `MADUOTV_HREFS` / 自动生成 `www.` 与 `http://` 变体）
     × `UA_POOL`（Win Chrome / Mac Chrome / Android Chrome / Safari / Edge，设了 `MADUOTV_UA` 就不轮换），
     每个 host 撞到拦截码就 `break` 换下一个 host（不会 5 个 UA 全打一遍，省请求也少触发风控）。
   - ② 出网代理 `MADUOTV_PROXY`：http/https 走 axios 内置 `proxy` 字段（含 basic auth），
     socks5 需要宿主装 `socks-proxy-agent`，装了才启用，没装打一行 warn 就跳过（不要 require 硬崩）。
   - ③ 自建反代 `MADUOTV_PROXY_BASE=https://proxy/?url=`：末尾拼 `encodeURIComponent(目标)`。
2. 补浏览器指纹头 `browserHeaders(ua)`：`sec-ch-ua` / `sec-ch-ua-mobile` / `sec-ch-ua-platform` /
   `sec-fetch-dest|mode|site|user` / `Upgrade-Insecure-Requests` / `Cache-Control: no-cache`。
   CF 的 bot score 很看这套，缺了容易被当脚本（403/466/挑战页）。
3. `HOST_ACTIVE` 记忆：哪条 host 变体成功就记下来，后续请求都用它，避免每条链接重新撞墙。
4. 限速 `MADUOTV_MIN_GAP`（默认 250ms）+ `throttle()`，降低连续请求触发风控的概率。
5. 失败诊断：每条通道的结果都进 `trail`，报错形如
   `抓取失败[direct] direct(chrome)=466, direct(chrome)=466,...；出口 IP 被 CDN 风控拦截，配置 MADUOTV_PROXY 或 MADUOTV_PROXY_BASE 换出口 @ URL`
   —— 一眼能分清"限流/封锁"还是"站点真挂"。
6. 绝对 URL（play 里的 m3u8 探测）跳过 host 变体循环（`hosts = isAbs ? [''] : hostVariants()`），
   否则同一条 CDN 链接会被重复打 4 次。

**踩坑**
- 公共 CORS 代理现在基本全废：`api.allorigins.win/raw` → 500、`codetabs /v1/proxy` → 521、
  `corsproxy.io` → 403。**别把兜底建在这些免费代理上**，要写就写"可配置模板"，让用户自建。
- `detail`/`home` 里 catch 住异常 return `{list:[]}` 会让宿主显示"方法执行成功但 0 条"。
  真要拦住问题，错误必须进 `OmniBox.log('error')`（本次保留 return 空 + error 日志的折中）。
- 沙箱能 200 而用户 466 时，别急着改解析逻辑——先证明"同一 URL 在两种出口下结果不同"，
  再去改通道层。否则会把好好的解析代码改坏。

**验证**
- `node --check` 通过。
- `/tmp/mdtv/`（stub `omnibox_sdk`/`spider_runner` + 真 axios 1.13.6，`NODE_PATH=/tmp/mdtv/node_modules`）：
  home 61 分类/11 轮播、category cate6 p2 20 条 pc=398、search「人妻」p3 20 条、detail 封面+播放源、
  play parse=0 双线路（53terg / 3terf 各一条，m3u8 200/19311B）。
- `/tmp/mdtv/stub466/axios.js` 模拟 maduotv 恒 466：
  ① 无兜底 → 报错信息含 `direct(chrome)=466 ... 出口 IP 被 CDN 风控拦截`，4 次请求（4 个 host 变体各 1 次）；
  ② 配 `MADUOTV_PROXY_BASE` → `反代通道成功` 并正常解析出 61 类/11 条；
  ③ 配死代理 + 反代 → 代理通道 warn 后落到反代成功，不阻塞。
- 提交 `58bff55` 推送成功，API 确认远端 32548B / `@version 1.0.1` / 含 `MADUOTV_PROXY_BASE` 与 466 提示。

**教训（可复用）**
- 非标准 4xx（466/451/520/521/523）先当成"边缘节点拦截"，走通道切换，别去猜站点业务错误。
- 通道链要按"成本"排序：直连（多 host × 多 UA，撞拦截码就跳）→ 代理 → 反代；
  每条通道的失败原因都记录，最后一次性打进错误消息。
- 代理/反代能力一律做成**环境变量 + 优雅降级**：缺依赖 warn 跳过，不 throw，不影响没配的人。

## #112 麻豆TV v1.0.2 —— 466 加 Reader 通道（r.jina.ai + X-Return-Format: html），并把「假成功 0 条」改成真失败

**触发**：v1.0.1（多 UA × host 变体 + 代理 + 反代）上线后用户仍贴 466，
且宿主日志最后一行是 `方法 home 执行成功`（0 条）。两个问题分开修：

**A. 还是 466 → 加第四条通道：公共 Reader**
- 直连（多 UA × host 变体）解决不了 IP 级封锁；用户宿主没配代理/反代时 1.0.1 等于没用。
- 新增 `READER_BASE`（默认 `https://r.jina.ai/`）+ `READER_ON`（`MADUOTV_READER=0` 关）+ `READER_KEY`（Bearer，也认 `JINA_API_KEY`）：
  `GET ${READER_BASE}${url}`，头 `X-Return-Format: html` / `X-Respond-With: html` / `X-Engine: browser` / `X-Timeout: 25`，
  **关键**：匿名请求若只带 `X-Return-Format` 会被判 html 走 curl 引擎（见 lessons #104），必须显式 `X-Engine: browser`。
- 校验 `status===200 && body.length>500 && !/Just a moment|Attention Required|challenge-platform|_cf_chl_opt/`，
  否则按 `reader=${status}(challenge)/len${n}` 记 trail；402/429/403 直接 break（Reader 限流，别硬重试）。
- 通道顺序：直连 → 代理 → **reader** → 反代；reader 排在反代前，因为反代要用户自建，reader 匿名就能用。
- 绝对 URL（m3u8 探测）**不走 reader**（`if (READER_ON && !isAbs)`），CDN 直连没问题，别浪费配额。

**B. 「执行成功 0 条」是谎报 → `fatal()` 上抛**
- 原来 `home/category/search/detail` 的 catch 都是 `log('error')` + `return {list:[]}`，
  于是全通道撞墙时宿主显示"方法执行成功"，用户以为脚本没生效。
- 加 `fatal(msg)`（`e.__fatal = true`），`fetchHtml` 末路 `throw fatal(...)`；
  四个方法 catch 里 `if (e && e.__fatal) throw e;` 再 return 空 —— 网络/封锁类错误向上抛，业务解析错误照旧吞掉。
- 报错文案里把可行动项写全：`可用 MADUOTV_PROXY / MADUOTV_PROXY_BASE 换出口，或检查 MADUOTV_READER_BASE 是否可达`。

**验证（沙箱）**
- `/tmp/mdtv/stubreader/axios.js`：maduotv.* → 466，`r.jina.ai/<目标>` → 返回本地夹具（home 77765B / cat 117261B / detail 151296B）。
  五方法全通：home 61 类 11 条、cat 20 条 pc=398、search 20 条、detail 名称+封面+播放源、play parse=0 拿到 m3u8；
  日志 `reader 通道成功 ... len=71716`。
- `MADUOTV_READER=0` + 466 stub → `ERRMSG=抓取失败[direct] direct(chrome)=466 ×4；出口 IP 被 CDN 风控拦截...`，**上抛成功**（不再 `OK 0 0`）。
- 真网（直连正常）`/tmp/mdtv/run2.js`：home 61/11、cat p2 20、search p3 20、play parse=0 双线路 —— reader 未触发，无副作用。
- 提交 `980a122` 推送成功；API 确认远端 35101B / `@version 1.0.2` / 含 `r.jina.ai`+`X-Return-Format`+`__fatal`。

**教训**
- 「多通道」里必须有一条**不依赖用户配置**的通道，否则等于没兜底；公共 Reader 就是这条。
- 采集源里 catch 完 return 空 = 把故障伪装成"没内容"，排查会被带偏；网络类错误上抛、内容类错误吞掉。
- Jina Reader 抓 SSR 页面用 `X-Return-Format: html` 拿到的是原始 HTML（不是 markdown），
  现有正则/JSON-LD 解析器可直接复用，无需改解析层。

## #113 thebjav 1.0.1 —— home 的 `filters` 必须是 map，不能是数组（宿主 Go 结构体硬约束）

**报错原文**
```
方法 home 执行异常: 执行脚本方法失败: 解析首页响应失败:
json: cannot unmarshal array into Go struct field SpiderHomeResponse.filters of type map[string][]models.SpiderFilter
```
偶尔还夹一条 `json: cannot unmarshal string into Go value of type models.SpiderHomeResponse`。

**根因**
1. `home()` 里写成了 `filters: [{ key:'sort', name:'排序', value:[...] }]` —— **数组**。
   宿主 `SpiderHomeResponse.filters` 的类型是 `map[string][]models.SpiderFilter`，即 **分类ID → 筛选项数组**，
   JSON 解组时直接炸，整个 home 失败（前端表现为首页空 + 控制台连报十几次）。
2. 第二条 string 报错是**连带产物**：home 里 `if (p === 1) throw e` 把网络异常抛出去，
   宿主把异常包成字符串回传，Go 端解组顶层时就变成 `cannot unmarshal string into Go value`。
   —— 两个报错其实是同一个坏习惯的两头：**返回值结构要稳，别让异常穿出 home**。

**修法（文件 `影视/颜色/thebjav.js`，v1.0.0→1.0.1）**
```js
function buildFilters(classes) {          // 顶层 key = type_id，value = 筛选项数组
  const defs = [{ key:'sort', name:'排序', init:'latest',
                  value:[{name:'最新',value:'latest'},{name:'随机',value:'random'}] }];
  const out = {};
  (classes || []).filter(c => c && c.type_id).slice(0, 8)
    .forEach(c => { out[String(c.type_id)] = defs.map(d => ({...d, value: d.value.map(v => ({...v}))})); });
  if (!Object.keys(out).length) out['1'] = defs;   // 兜底：保证 map 非空
  return out;
}
// home(): filters: buildFilters(classes)
```
- 每个筛选子项保持 `{ name, value }`（不要 `{ n, v }`，见 lessons #11/#13），默认值用 `init`。
- `category()` 同步吃 `p.filters.sort`（`const sort = String(p.sort || ext.sort || ext.order || flt.sort || 'latest')`），
  否则前端点了「随机」后端不认，等于筛选项是装饰。

**顺手修的两个隐藏坑**
- `home` 里第 1 页失败改成 `log('error') + break`（不再 throw），保证永远返回 `{class, filters, list}` 合法对象。
- `buildClasses` 原来按 `count > 0` 过滤；断网回退的内置分类表 `count: 0` → **分类被全部滤掉，首页 class 空**。
  改成「整批都没有正数计数时不按 count 过滤」：
  ```js
  const hasCount = (cats||[]).some(c => c && Number(c.count) > 0);
  const used = (cats||[]).filter(c => c && (!hasCount || Number(c.count) > 0));
  ```

**验证**
- `/tmp/tbj_shape.js`：home 返回对象、class 7 个、filters 是 map（键 `1,3446,3447,3448,3449,3452,3705`）、
  每个值都是数组、筛选项含 key/name/value、可 JSON 序列化；`category({filters:{sort:'random'}})` 正常翻到随机页。
- 断网模拟（`THEBJAV_HOST=https://127.0.0.1:9`）：home 仍返回 `{class:7, filters:map, list:0}`，PASS。
- 原 `/tmp/tbj_test.js`（五方法）与 `/tmp/tbj_edge.js`（playId 各种形态）回归通过。
- 提交 `dc8be97` 推送成功；API 确认远端 31383B / `@version 1.0.1` / 无 `filters: [{` 残留。
- 全仓扫描 `grep -rn 'filters: *\[' --include=*.js` → **0 命中**，其它源（图图短剧 buildFilters、红果 homeFilters、木偶等）本来就是 map，只有 thebjav 写错。

**教训**
- OmniBox 宿主是 Go 结构体解组，**返回值形状错 = 整个方法失败**，且报错在 Go 层、脚本日志里看不出来。
  写完 home 先自查：`Array.isArray(result.filters)` 必须是 false。
- home/category 这类入口方法不要向外抛网络异常：抛出去宿主会包成字符串，反而把「超时」变成「格式错」。
  网络问题 → log error + 返回结构完整的空数据；格式问题 → 自己先修。
- 兜底数据表（内置分类）不要带 `count: 0` 这种会被下游过滤条件吃掉的值，过滤条件要能识别"整批都是兜底"。

## #114 thebjav 1.0.2 —— 「没有详情页」= detail 裸返回对象，宿主只认 `{ list: [...] }`

**症状**：首页正常出片，点进去空白/提示没有详情页；脚本日志里 `[detail] ... 播放码已解析` 全都正常，
`node` 单测 detail 拿到字段齐全的对象 —— 即"脚本没报错，界面就是空的"。

**根因**：`detail()` 结尾写的是
```js
vod.vod_play_from = 'thebjav';
vod.vod_play_url = `正片$${playId}`;
return vod;              // ❌ 裸对象
```
宿主 `detail` 的响应类型是 `{ list: VodItem[] }`（见 api-reference：`detail` → `{ list: [...] }`），
裸对象里没有 `list` 字段，宿主解出来是空详情 → 前端"没有详情页"。

**修法**
```js
return { list: [vod] };   // ✅
```
版本 1.0.1 → 1.0.2，`eb51541` 推送。

**为什么容易踩**
- home/category 的 `list` 在返回值里是数组字段，而 detail 的 `list` 是**最外层容器**，两者形状不同，
  写顺手就 return 了对象本身。
- 这种错**不会报错**：Go 解组到 `{list:[]}` 空值时只当"没有数据"，日志一片正常。
- 单测如果直接断言 `d.vod_name` 也会通过（因为裸对象本身字段全），必须断言 `d.list[0]`。

**自检清单（所有源通用）**
| 方法 | 必须的外层形状 |
|---|---|
| `home` | `{ class:[], filters: {分类ID: [筛选项]}, list:[] }` |
| `category` | `{ page, pagecount, total, limit?, list:[] }` |
| `search` | `{ page, pagecount, total, list:[] }` |
| `detail` | `{ list:[vod] }` ← 最容易漏 |
| `play` | `{ urls:[{name,url}], flag, parse?, header?, danmaku? }` |

顺手全仓扫了一遍 `async function detail` 的最后一个 `return`：除 thebjav 外全部已是 `{ list: ... }`
（`AListTvbox.js` 那处是 catch 里的 `{ list: [] }`，误报）。以后新源合并前跑这条：
```bash
for f in $(grep -rl 'async function detail' --include=*.js .); do
  awk '/^async function detail/{flag=1} flag{print} /^}/{if(flag){flag=0}}' "$f" | tail -6 | grep -E '^\s*return '
done | grep -v 'list'
```
**验证**：`/tmp/tbj_e2e.js` —— home 40 条 → detail `{list:[1]}` 有名/有播放源 → play parse=0 拿到 m3u8 →
category 20 → search 20（total 64412）→ 非法 id 抛错，8/8 PASS。

## #115 thebjav 1.0.3 / 七区 1.0.2 —— 详情页有内容但「没有集数/播放按钮」= 只给了 legacy 播放字段

**症状**：`detail` 返回 `{ list: [vod] }` 正常，名称/封面/简介都出来了，**详情页没有播放按钮/集数**。

**根因**：detail 只写了 legacy 两个字段
```js
vod.vod_play_from = 'thebjav';
vod.vod_play_url  = `正片$${playId}`;
```
新版前端渲染集数走的是结构化 **`vod_play_sources: PlaySource[]`**（`{ name, episodes: [{ name, playId }] }`），
只给 legacy 时详情页解得出元信息、但拉不出线路 → 没有播放按钮（同一坑见 references/detail-missing-playlines.md 第 4 条）。

**修法（两份都给，同源生成，别写两遍逻辑）**
```js
const episodes = [{ name: '正片', playId }];
vod.vod_play_sources = [{ name: 'thebjav', episodes }];      // 新版前端读这个
vod.vod_play_from = 'thebjav';                                // 旧版 UI 读这个
vod.vod_play_url  = episodes.map(e => `${e.name}$${e.playId}`).join('#');
```
多线路源（七区）同样处理：`playSources = good.map(x => ({ name: x.name, episodes: [{ name:'正片', playId:x.playId }] }))`，
和 `playFrom/playUrl` 用同一份 `good` 数组生成，避免"按钮有但点开是另一条线"。

**验证**：`/tmp/tbj_playline.js` —— detail `{list:[1]}`、`vod_play_sources` 非空、
source 含 `name/episodes`、episode 含 `name/playId`、legacy 字段保留、**用 `episodes[0].playId` 调 play 拿到 m3u8**，7/7 PASS。

**自查清单（详情页三件套，缺一个都表现为"没按钮"）**
1. 外层 `{ list: [vod] }`
2. 内层 `vod_play_sources: [{ name, episodes: [{ name, playId }] }]`，**episodes 不能为空**
3. legacy `vod_play_from` / `vod_play_url` 保留（`名称$playId#名称$playId`）

全仓扫描 `grep -rl vod_play_url | xargs grep -c vod_play_sources` → 只剩 `七区`（本次已修）是 0 命中；
其它 `1` 命中的文件已同时具备两种字段。

**推送踩坑**：`git push` 这次连报 `GnuTLS recv error (-110): The TLS connection was non-properly terminated`
（沙箱到 GitHub 的 TLS 被掐），本地 commit `30fd386`、`9a0e774` 都在，但远端仍停在 `eb51541`;
**必须循环重试 + 每次用 API 校验远端 HEAD**（第 2 次就成功），不能看 push 命令返回码就收工
——"看起来 push 过了"和"远端真有这个 commit"是两件事。

## #116 新增站点适配：好色TV / XChina / TaiAV

**好色TV (hsex.icu)**
- **适配逻辑**：使用 `OmniBox.pq` (cheerio) 抓取 `list-{pg}.htm` 列表；详情页正则提取 `videoUrl` 直播流。
- **坑点**：`.row .col-xs-6.col-md-3` 类名需要精确遍历，`each((i, el) => { const item = $(el); ... })` 模式最稳定。

**XChina (xchina.co)**
- **适配逻辑**：使用 AJAX 接口 `/index.php/ajax/suggest` 进行搜索；首页通过 `.html` 页面解析。
- **坑点**：Cloudflare 强风控，必须在 `request` 层实现 `User-Agent` 伪装，且可能需要配置代理。

**TaiAV (taiav.com)**
- **适配逻辑**：完全基于 API (`/api/getcontents`, `/api/getmovie`) 采集，相比页面解析更稳定。
- **坑点**：UA 必须使用手机端（如 iPhone），否则 API 可能会返回空或拒绝。

**推送**：三个文件均已提交 `69f1adf` 并 API 确认推送成功。

## #117 花都影视适配新域名 hd.xiaomaladach.wiki

**根因**：原站点域名失效，用户提供新地址 `https://hd.xiaomaladach.wiki/`。

**处理**：
1. 确认该站点仍基于原先的 MacCMS 自研框架，URL 路由结构（/vodshow, /voddetail, /vodplay）未变。
2. 对 `/workspace/OmniBox-Spider/影视/采集/花都影视.js` 进行全量域名替换。
3. 验证：由于该脚本本身设计为支持 `process.env.HDYS_HOST` 动态注入，此次直接更新默认 host 即可兼容。

**注意事项**：此类站点若再次出现连接失败（HTTP 000 / Connection Reset），优先检查网络代理是否支持 Wiki 域名，必要时通过 `HDYS_HOST` 环境变量指定新镜像。

## #117 85PO 采集源适配（85ro.com 同源镜像 / KVS 系统）

**站点识别**：用户给 `www.85po.com`，CF IP 级封禁（403 "Sorry, you have been blocked"，非 JS challenge）。
- 镜像 `www.85ro.com` 同源可达（首页 70KB），`85po.net` 备用；脚本域名池默认 85ro 打头，遇 403/466/CF挑战自动轮换。
- 日文评测站 min-ero.jp 证实 85po.com/85po.net/85ro.com 内容相同、域名常换。

**站点结构（KVS Kernel Video Sharing）**：
- 列表卡片：主列表是 `div.item > a[href*="/v/"][title]`，标题在 a 的 title 属性 + `<strong class="title">`；真实封面在 `img[data-original]`（`src` 是 1x1 占位 base64 必须跳过）。
- **坑**：首页导航推荐用的是 `a.drop-card`，只有 6 条；主列表 div.item 才是 30+ 条。第一版只解析 drop-card → 首页才 6 条。修法：主用 div.item > a[title]，drop-card 仅兜底。
- 路由：`/v/{id}.html` 详情；`/latest-updates/{N}/` 最新；`/most-popular/`、`/top-rated/`、`/tags/{slug}/{N}/`、`/search/{urlencode(kw)}/{N}/`。中文搜索关键词必须 encodeURIComponent（如 美脚 → %E7%BE%8E%E8%84%9A）。
- 详情：内联 `video_url`(480p) / `video_alt_url`(720p) / `video_alt_url2`(1080p)，配 `*_text`；get_file 直链带 v-acctoken，HEAD 实测 302 跳 CDN，parse=0 返回让播放器跟随。封面 og:image → preview.jpg；时长 `<meta property="video:duration" content="秒">`；标签 /tags/{slug}/。
- 分页 pagecount 从分页链接 /N/ 取最大值（实测最新 2257 页）。

**验证**：/tmp/test85po.js 用 stub SDK（真实 https 抓 85ro.com）15/15 PASS——home 35 条/27 分类、category 24 条、tag 路径正确、search 中文、detail 三档画质、play 首选所选档/默认 1080p、parse=0。

## #118 85PO v1.0.1：detail 返回结构必须是 vod_play_sources=[{name, episodes}]
**用户报「没有详情页」**——v1.0.0 的 detail 把播放档位写成了 `vod_play_sources: [{name, playId}]`（无 episodes），宿主渲染详情页拿不到剧集列表，判定无详情页。
- 全仓所有可用脚本（3Movs.js/thebjav 等）detail 都是 `vod_play_sources: [{name, episodes: [{name, playId}]}]`，`vod_play_from`/`vod_play_url` 用 `$$$` 分隔多线路、线路内剧集用 `#`。
- **修法**：每个画质档位（1080p/720p/480p）作为一条播放线路，`episodes: [{name:"正片", playId: vodId#档位}]`；`vod_play_from = sources.map(s=>s.name).join("$$$")`；`vod_play_url = sources.map(s=>s.episodes.map(e=>e.name+"$"+e.playId).join("#")).join("$$$")`；补 `vod_tag:"video"`。
- **教训**：新脚本 detail 返回结构必须对齐仓库模板（3Movs.js L759-815）：`vod_play_sources` 里的每条线路必须有 `episodes` 数组，绝不能只有裸 playId。仅自测 `_play_sources_for_scrape` 通过不代表宿主详情页能渲染。
- v1.0.1 真网 15/15 PASS，Contents API PUT 推送 cf51a4888cba，本地 FETCH_HEAD 对齐。

## #119 85PO v1.0.2：「没有详情页」真正根因是 detail 入参漏了 videoId
- v1.0.1 修了 vod_play_sources 结构（episodes），但用户仍报没详情页。
- **真因**（skill 文档 `references/maccms-detail-line-compat.md` 第1条）：宿主调用 detail 传的是 `params.videoId`，不是 `id/ids/vod_id`。我照抄 3Movs 结构时只改了返回体，入参还写 `params.vod_id || params.vodId || params.id` → 宿主点进来 raw 为空 → normalizeVodId 返回空 → 抛错/空列表 → 前端无详情页。
- **修法**：detail 入参 `params.videoId || params.video_id || params.vod_id || params.vodId || params.id || params.ids`；play 入参同样补齐这些别名。宿主真实调用 `detail({videoId:'/v/38740.html'})` 现返回 1 条+3 条线路。
- **教训**：新脚本 detail/play 入参必须优先解析 `videoId`（宿主点击详情传这个），再兼容 video_id/vod_id/vodId/id/ids。只顾返回结构、漏了入参别名，等于白改。自测要用宿主真实参数名 `videoId`，别只用自己习惯的 `vod_id`。
- v1.0.2 真网 6/6（videoId 系列）+15/15（全量）PASS，Contents API PUT 推送 fadce970e77c，本地对齐。

## #120 91WZ 1.0.0：静态 HTML 站（91wz.life）适配模板
**用户要求为 https://91wz.life/ 适配脚本**（91网址，静态 nginx 站，无 CF）。
- **站点事实**：纯静态 HTML，带不带 UA 都 200；卡片 `li.nx-card`，其中 `<span class="nx-card__ad">广告</span>` 的是站外博彩广告必须跳过（真实卡片链接 /video/play/）。封面 img.cdn202608.com webp 无防盗链。
- **路由**：首页 `/`；分类 `/video/Categories/{id}.html` 与翻页 `/video/Categories/{id}-{page}.html`（实测 1-1376）；搜索 `/search/keyword/wd/{encodeURIComponent(kw)}.html` 与翻页 `{kw}-{page}.html`（GET form `/search/keyword.html?wd=` 也可用）；详情/播放 `/video/play/{vid}-{sid}-{nid}.html`。
- **坑**：`nid` 是路由占位，167-1-1/2/2 都返回同一片源 → 详情按单集处理，不要试图解析多集。
- **播放**：详情页单个 application/ld+json 的 @graph 里 `@type=VideoObject`，`contentUrl` 直接是 m3u8 直链（m3u8.cdn202608.com，200 mpegurl）→ parse=0 返回。thumbnailUrl 是数组取 [0]；duration 是 ISO8601(PT1H26M) 需转换；interactionStatistic 取 WatchAction.userInteractionCount 作观看数。
- **detail/play 入参**：`p.videoId || p.video_id || p.vod_id || p.vodId || p.id || p.ids`（吸取 #119 教训，videoId 放首位）。vod_id 统一用 `/video/play/{vid}-{sid}-{nid}.html` 路径。
- **验证**：/tmp/test91wz.js stub SDK真网 19/19 PASS（home56条去广告、category/搜索翻页不同、detail videoId/video_id/纯id、play m3u8/直链透传、parse=0）。
- 推送：Contents API PUT 95dc5e175e6a（16893B），本地 FETCH_HEAD 对齐；lessons 现 2320 行。

## #121 AVHU 1.0.0：剔除 VIP 专区/VIP 内容 + 从 video.js 逆向 play-url API
**用户要求为 https://avhu.com/ 适配脚本并「去除VIP专区及内容」**（91热爆，KVS/91rb 系，前端 rb 主题）。
- **协议坑**：443 TLS 握手被 reset（curl 000），但 http://avhu.com/ 200（113KB）→ 默认 HOST 用 `http://avhu.com`，别用 https。
- **VIP 三重剔除（关键交付）**：① 分类表从首页 `/categories/{slug}/` 导航提取，天然不含 VIP 入口（顶部 `/vip.html` 是开通页，不在导航分类里）；② 列表/搜索按卡片块 `rb-badge--vip` / `rb-hero-vip` 标记过滤（home 88 条剔了 14 条 VIP）；③ detail/play 拿 dataPlay 后主动调 play-url 验证，VIP 返回 `code=40301` / `vip_locked:true` → 返回空。
- **VIP 判定正则不可靠**：详情页顶部是「开通 VIP」（带空格），`开通VIP` 正则漏判 → 必须改以 play-url 的 `code=40301` 为权威信号（HTML 标记只作辅助）。这是 17/18 → 18/18 的关键修复。
- **播放链逆向**（详情页无明文 m3u8，只能从 video.js 挖）：播放器 `<figure class="qb-video rb-player-fig" data-play="{ref}">`；`/tpl-static/theme-rb/video.js` 里 `o(e,t)=(vpApi.base||"/public")+e+"?"+t+"&domain="+host`，`fetch(o("/play-url","ref="+encodeURIComponent(dataPlay)))` → `GET /public/play-url?ref={ref}&domain={host}` 返回 `{code:0,data:{play_url:"https://delivery.douyinpaly.com/.../master.m3u8"}}`，无 header/cookie 即可，parse=0 直出。ref 来自详情 data-play（小白 1875864047 / VIP 582491111），不是视频数字 ID（用视频 ID 当 ref 会返回 40401）。
- **路由**：首页 `/`；分类 `/categories/{slug}/` 与 `/categories/{slug}/{page}/`；搜索 `/search/{encodeURIComponent(kw)}/` 与 `/search/{kw}/?page={n}`（GET `/search/?wd=xx` 会 301 到 `/search/xx/`）；详情 `/videos/{id}/{slug}/`。
- **卡片**：`<a class="rb-card" href="/videos/{id}/{slug}/">` 块，标题在 `span.rb-card-title`，真封面在 `img src`（imga.yunimg.org 无防盗链），时长 `span.rb-dur`。
- **验证**：/tmp/avhutest/run.js stub SDK 真网 18/18 PASS（含 VIP detail/play 剔除、m3u8 直链、分类/搜索翻页不同）；node --check 过。
- 推送：Contents API PUT 34990a0d2e7f（20724B），本地 FETCH_HEAD 对齐，API 回读 @version 1.0.0 + 五方法/40301/isVipBlock 全在。

## #122 91WZ 1.0.1：「沙箱 19/19 通过但宿主 0 条」= 本地 stub 与宿主 SDK 的返回结构不一致

- **现象**：用户宿主日志 `[91wz] home 卡片 0 条` + `方法 home 执行成功 91WZ获取不到内容`，但我本地真网测试全过。
- **根因**：宿主 `OmniBox.request(url, opts)` 返回 **`{statusCode, body}`**，旧 `fetchText` 只读 `res.data`（`html = res && res.data != null ? String(res.data) : ""`）→ 宿主下恒空。我本地 stub 恰好返回 `{data}`，所以沙箱掩盖了问题。**对照同仓库正常工作的 3Movs.js / AV01.js，它们都读 `res.body` + `res.statusCode`。**
- **修法**：`fetchText` 取值兼容 `res.body`（优先）→ `res.data` → `res.content` → 裸字符串 → body 可读流；并校验 `statusCode` 非 2xx 直接抛错（旧版完全不校验，HTTP 403 也当空 body 静默 0 条）。
- **副修**：卡片 class 有 `nx-card` / `nx-card nx-card--drama` / `nx-card nx-card--short` / `nx-card nx-card--ad` 四种变体，旧正则 `/<li\s+class="nx-card"/` 精确匹配漏掉 drama/short（首页 68/88 条）。改前缀匹配 `/<li\s+class="nx-card[^"]*"/`，广告仍按 `nx-card__ad` 跳过。
- **通用教训**：写宿主脚本时，**本地 stub 必须模拟宿主 SDK 的真实返回结构**（去读仓库里已在宿主跑通的脚本怎么取字段），否则「沙箱全绿、宿主全 0」。对 `request` 的返回永远做多结构兼容 + 状态码校验，别赌单一字段名。
- **验证**：两种 stub（宿主 `{statusCode,body}` 与旧 `{data}`）分别 `node test91wz_host.js` / `test91wz.js`，均 19/19 PASS（home 56 条、分类 p1 23 条 pagecount=1376、搜索 12 条、detail/play m3u8 parse=0）。
- 推送：commit `5fefdb744625`（git push 直连一次成功），API 回读 @version 1.0.1 + statusCode/res.body/nx-card[^ 全在。

## #118. 红果 2.4.9：签名对拍法、IPv6-only DNS 与「30x 跳回域名」的坑（2026-12-17）

**背景**：用户报「红果.js 之前参考的仓库有更新，你也修复一下」。上游 `N3urda/hongguoTV`（Signer.kt / AesV3）改动后，本脚本 medusa 已与上游不一致。

### 一、签名对拍（最省时间的定位法）
- 别靠肉眼 diff 算法，先做**字节级对拍**：把上游实现 require 进来，固定 `Math.random`/`Date.now`，同一 URL+khronos 各生成一份 medusa，`Buffer.equals` 比较；不一致再逐层下沉。
- 本次四层定位顺序（每层都是「先证明这一层相同，再往上找」）：
  1. `xmxor` / `keyHash` / `AesV3.encrypt` 单测对拍 → 全 equal，排除底层；
  2. 抓两边明文 `packed` → diff 偏移 9（= transformed 首字节）；
  3. 抓两边 `message` → 用 python 递归解析 protobuf，逐字段 diff → **只有 env.field1 / env.field7 不同**。
- 根因：`v3mdRand32() % 21 + 100` vs 上游 `Math.floor(Math.random() * 21) + 100`。**取模不等于按比例缩放**，值域分布完全不同（rand32%21=2 → 102，而上游给 110）。
- 另外两处真差异：branch1 上游是 36 字节（`querySm3[0:16] + bodyMd5 + le32(sumMd5([querySm3,bodyMd5]))`），旧版只返回 20 字节 SM3 截断；branch2 必须用上游自己的 `BRANCH2_SV` / `BRANCH2_ORDERS`。
- 收尾标准：**12 组（3 khronos × 4 query）全部逐字节相等**再落盘。

### 二、从上游抽取实现的改名副作用（踩坑）
- 用正则 `\bflat\b` 之类批量改名会误伤成员调用：`rows.flat()` → `rows.v3mdFlat()`，直接 `TypeError: rows.v3mdFlat is not a function`。
- 改名只替换 `function X(` / `const X =` 与**裸引用**，改完 `grep -n "\.v3md[A-Z]"` 自查一遍成员访问。

### 三、IPv6-only DNS：分类/首页全部 EAI_AGAIN
- 症状：`home` 正常（走缓存/App），`category` 报 `getaddrinfo EAI_AGAIN hongguoduanju.com`；`getent hosts` 只回 IPv6（`240e:...`），本机无 IPv6 出口 → Node 直接 EAI_AGAIN。
- 两层修法：
  1. **DoH 动态取 IPv4**（`https://223.5.5.5/resolve?type=A&name=`、`https://doh.pub/dns-query`，需 `Accept: application/dns-json`；Cloudflare `1.1.1.1` 在本环境空返回）。与内置 IP 合并、缓存 10 分钟。**别写死 IP**，CDN 会漂移。
  2. **`ipMap` 让 30x 跳转沿用同一 IP**——这是本次真正的隐藏坑：`/category/x?page=1` 用 IP 直连返回 **301**，默认跟随就会跳回域名再撞 DNS，最终错误仍是最初那条 EAI_AGAIN，看起来像「直连兜底没生效」。实现上在 `httpRequest` 里命中 `ipMap[host]` 就设 `Host` 头 + `servername`，并把每一跳的 hostname 换成 IP。

### 四、总页数别猜
- 站点 SSR 的 `loaderData.category_$.pagination = {total:800, pageNum, pageSize:24, totalPages:34}` 就是权威值。
- 旧代码 `pagecount = list.length >= 12 ? page + 1 : page` 会让第 1 页报 2 页、第 2 页报 3 页，翻页器永远算不出末页。写个递归 `paginationOf(data)` 找 `pagination.totalPages` 比猜稳。

### 五、App 独有剧集没有官网路由数据
- App 搜索能搜到、官网 `/detail?series_id=` 返回无 `_ROUTER_DATA` 的剧集，旧逻辑「App 分集 > 3 才用 App」会掉进 SSR 分支直接抛错。
- 修法：`appCount > 0` 就直接用 App 分集，SSR 降级为「可选补元数据（失败忽略）」，并把搜索阶段拿到的 `series_name/cover/intro` 按 `series_id` 缓存回填。

### 六、播放与本地流服务
- `play` 返回要给**单值 `url`**，部分宿主只读 `url` 不读 `urls`。
- 宿主内嵌执行（vm / 打包）时没有 `__filename`，`spawn(process.execPath, [__filename, ...])` 必然失败还白等 4 秒；先判 `typeof __filename === 'string'`，没有就直接同进程 `http.createServer` 监听，取址 4s → 9ms。
- 验证流服务要真拉一次：带 `Range: bytes=0-65535` 请求 `/media.mp4`，期望 `206 video/mp4` 且首字节是 `00 00 00 1c 66 74 79 70`（ftyp）。

**验证**：`/tmp/hg_final.js` 11/11 PASS（home 4 类 20 条、cat p1/p2 各 24 条 pagecount 稳定 34/total 800/limit 24、rank 20 条 pc=5、search、detail 79 集含 legacy 字段、play 1080 走 127.0.0.1:10008、App 独有剧集详情有 1 条线路）；`/media.mp4` 实测 206 + ftyp。
**推送**：commit `7e2f121`，git push 直连一次成功（`705ec8d..7e2f121`），API 回读远端 sha `883f3a248f46`、`@version 2.4.9` 及 v3mdQueryBodyTs / class V3MDAes / resolveSiteIps / ipMap / categoryResultOf / _appSeriesMeta / spawnedOk 全在。

---

### #118 西瓜短剧（xgshort.com）：站群域名池 + 自动游客注册 + 免费/付费集的 402 判定

**触发**：用户要求给 https://www.xgshort.com/ 适配脚本，并明确「打开网站会自动注册游客帐户」。

**1) 主域被 CF 直封时，先找站方自己的域名池，不要急着上代理**
- `www.xgshort.com` 在本机恒 **403 Cloudflare「Attention Required! | You have been blocked」**（换了 UA/全套 sec-ch-ua/sec-fetch-*、http 80、无 www、HEAD/GET 全都 403）。这是**站点直封不是 JS 挑战**，任何 `r.jina.ai` / allorigins / codetabs / corsproxy 免费代理都救不了（本机 jina 连 example.com 都 000）。
- 正确做法：找站方的**发布页**（页脚/导航的「地址发布」「防失联」）。本例 `https://xgdj.tv/dizhi/` 一次给出 **74 个备用域名**，实测 6 个 200 且内容/路由完全一致；站内页面还内嵌 `data-dz-list="aixgdj.com,aixgdj.net,…"`，可以运行时自动补池（本脚本 `learnHosts()` 就是干这个的）。
- 域名池写法沿用 85PO 那套：`env XGS_HOSTS` 逗号分隔 → `DEFAULT_HOSTS` → `HOST_ACTIVE` 记忆 → `isBlocked(status,body)` 命中就 `rotateHost()` 换下一个，命中成功的记回 `HOST_ACTIVE`。**403/466/429/503/520 与挑战文案都算拦截**。

**2) 详情 URL 后缀同一站内不统一，必须双候选**
- `f9693b8abd034434` / `4ac68b248c8aa336` / `6e3e9b6e88000582` 的 `/watch/details/{id}.html` → **301**，必须用 `-io.html`；
- `6a60c2d6b2283e06d44f6778` 反过来：`-io.html` **404**、`.html` 200。
- 结论：先 `-io.html` 再 `.html`，取第一个含 `dmWatchMeta` 的；`fetchPage` 要跟 3 跳重定向（301 也可能直接跳到 `-io`）。

**3) 免费集 / 付费集的判定信号在 m3u8 的状态码**
- 免费集 `GET /play/{id}/{n}.m3u8` → 200 `application/vnd.apple.mpegurl`，**不需要 Cookie、不需要 Referer**；
- 付费集同一个 URL → **402 + 0 字节**。抽样 8 部剧里 7 部只免费第 1 集（`coin` 68 金币），有 1 部连 ep1 都 402。
- playlist 里 KEY 与分段都是 cloudfront **绝对地址带 auth_key**（约 1 小时有效，每次取 m3u8 重新签发），实测 key 200/16B、`seg_000.ts` Range 请求 206 → 直接 `parse: 0`，不要自作聪明去拼 CDN 路径。
- 选集按钮已经把 `data-ep-src` 写好了（`/play/{id}/{n}.m3u8`），所以 `playId` 用 `{id}|{n}`、`play()` 里拼回 URL 即可；**别用 `#` 做分隔符**——legacy `vod_play_url` 用 `#` 分集、`$$$` 分线路，会打架。
- 付费集建议在集名里直接标出来（`第2集·金币68`），用户点之前就知道要解锁。

**4) 「打开页面自动注册游客」= 两步 JSON 协议，token 在 Set-Cookie 不在 body**
- `POST /account/guest`，`Content-Type: application/json`：
  - body `{}` → `{"code":0,"data":{"credentialInstruction":{"action":"ACQUIRE","siteKey":"seo_site_37","sdkUrl":"…/sdk/guest.js","timeoutMs":8000,"reason":"NO_IDENTITY"}}}` —— **不建号、不发 cookie**；
  - body `{"failed":true}` → 直接建号：`data.isGuest=true`、`data.id`、`data.username`，响应 `Set-Cookie` 下发 `dfv_token`（JWT HS384，exp≈15 天）+ `__Host-df_dc_old_session`。
- 前端那套是「先按 ACQUIRE 去加载第三方 `guest.js`，超时/失败再回填 `{failed:true}`」，**脚本里直接发 `{failed:true}` 一步到位**。
- token 要落 `OmniBox.setCache`（12 天），后续所有请求统一带 `Cookie: dfv_token=…`；`/account/me` 可验号（`{"data":{"isGuest":true,"id":…}}`），`/account/assets` 对游客是 `null` —— **游客号不解锁付费集**（这点要在交付说明里讲清楚，别让用户以为是没注册成功）。

**5) 两个自己踩的坑**
- **Node header 合并后必须删 `undefined`**：`Object.assign(headers, opt.headers)` 之后如果没有清掉 `undefined`，请求直接抛 `Invalid value "undefined" for header "sec-fetch-user"`。修法：合并完成后统一 `for (k of keys) if (merged[k] === undefined || null || '') delete merged[k]`。教训是「默认头里用 `undefined` 表示不发送」这种写法在 merge 场景下必须最后兜一遍。
- **首页 section 拆分 + 去重**：首页 6 个 `section.content-section`（第 1 块 `<h1>最受欢迎</h1>` 12 张，其余 5 块 `<h2><a href="/category/{slug}/">` 各 10 张），跨块有重复 → 按 `data-article-id` 去重后剩 45 条；`vod_remarks` 用「区块名 · genre」拼接，List 里才看得出推荐位。

**6) 其他站点事实**（改代码前必看）
- 搜索 `/search/?keyword=` **只有 10 条且无分页**（`&page=2` 返回完全相同的结果，`/search/page/2/` 是空标题无效页）→ `search()` 里 `page>1` 直接返回空，`pagecount=1`。
- 分类 `/category/{slug}/page/{n}/` 分页，`?page=` 无效；`?sort=hot|newest|finished` **完全没有效果**（首 3 条 id 恒定）→ 不要给 filters。
- 分页总数唯一权威：`第 1 页 · 共 150 部`（中间是 `·`），`pagecount = ceil(total/36)`。
- 列表封面真图在 `img[src]`（cloudfront `d34cyn147y57zs.cloudfront.net`），`a.poster` 的 inline style 里是 `list_placeholder` 占位图，必须跳过。
- 详情 `dmWatchMeta` 的 `data-poster` 才是正确封面；`og:image` 是 `xgdj.tv/cdn-img/{base64}.jpg` 代理图，能不用就不用。

**验证**：`/tmp/xgs/run.js` 五方法全通（home 45 条/6 分类、cat real p1 36 条 pc=5 total=150、p3 首条不同、search 10 条、detail 16 集/8 集两种后缀、play 免费 200 付费 402）；`/tmp/xgs/edge.js` **15/15 PASS**（全 URL/-io 后缀/纯 .html/不存在 id/空参 × detail，直链/`id|n`/`id#n`/站内路径/空参 × play，空词/第 5 页 × search，越界页/home p2/不存在 slug × category）；`/tmp/xgs/batch.js` 抽 6 部 **详情 6/6、封面 6/6、免费集 m3u8 6/6**；游客注册实测 `id=11690915 isGuest=true`，`/account/me` 回 `{"code":0,...,"isGuest":true}`。
**推送**：`git push` 走 GnuTLS 仍不稳，用 GitHub Contents API PUT 新建文件成功，commit `2c9327a48ff8`，API 回读远端 sha `d806f7906977`、31716B、`@version 1.0.0`、`account/guest`/`dmWatchMeta`/`dm-watch-ep`/`XGS_HOSTS`/`vod_play_sources` 全在；本地 `git reset --soft` 对齐远端，工作区干净。

---

### #119 同一个 `json: cannot unmarshal string into Go value of type models.SpiderHomeResponse` 有两个独立成因：漏了 `runner.run()` 也是

**场景**：#86 已经归纳过「stdout 被日志污染」。但西瓜短剧 v1.0.0（新建、零依赖原生 https、vm 侧 15/15 全过）上宿主，`home` 立刻报同一句 unmarshal string，而且**日志里连脚本自己的 log 都没有**（只有「执行方法: home」「方法 home 执行异常」）。

**根因（第二个成因，比 stdout 更常见）**：新脚本尾部只写了
```js
module.exports = { home, category, detail, search, play };
```
漏了宿主约定的一整套注册：
```js
const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");
module.exports = { home, category, detail, search, play };
runner.run(module.exports);     // ← 缺这行，宿主拿不到 handler，拿到的是一段字符串
```
宿主 runner 没注册 handler 时不会报「方法未定义」，而是把某种字符串塞回来 → Go 侧 unmarshal 到 `SpiderHomeResponse` 就报 string。

**判据（30 秒定位）**：
1. `grep -nE "require\(['\"]?(omnibox_sdk|spider_runner)|runner\.run" 脚本.js` —— 三个都得有；
2. 报错里**完全看不到脚本的日志行** → 优先怀疑 runner 注册，而不是 stdout 污染（stdout 污染时至少能看到日志被宿主读成「响应」）；
3. 报错里能看到部分日志/JSON 片段错位 → 才是 #86 的 stdout 问题。

**修法（两个一起做，成本很低）**：
- 尾部补 `runner.run(module.exports)`，并用 try/catch 包住，本地直跑时退化成 `require.main === module` 分支（调试输出打到 **stderr**，绝不能打 stdout）；
- SDK 用「可降级」写法，便于本地无 SDK 环境调试：
```js
let OmniBox = null, runner = null;
try { OmniBox = require('omnibox_sdk'); } catch (_) { OmniBox = null; }
try { runner = require('spider_runner'); } catch (_) { runner = null; }
if (!OmniBox) OmniBox = { log() {}, getCache: async () => null, setCache: async () => {} };
```
- 顺手把 #86 的双层 stdout 守卫（`process.stdout.write` + `fs.writeSync`/`fs.write` 对 fd 1 重定向 + 日志信封/标量判定）贴在**所有 require 之前**——反正新脚本迟早要踩。

**验证（照 #86 的四变体矩阵来，别只测一种）**：`/tmp/xgsout/variants/{A,B,C,D}/node_modules` 造 4 种 `omnibox_sdk`：A 调用时现取 `process.stdout.write(JSON.stringify({level,message}))`、B require 时 `bind` 成常量、C `fs.writeSync(1, 文本行)`、D `process.stdout.write(JSON.stringify(字符串))`（就是宿主报错的那种形态）；`spider_runner` stub 实现「取 argv 方法名 → 调方法 → 结果 `JSON.stringify` 写 stdout」。四个变体下 `node 脚本.js home '{}'` 的 **stdout 都只剩 1 个 object**（`class,list,filters`，14642B），日志全部落在 stderr。category/search/detail/play 同样过（`page,pagecount,limit,total,list` / `list` / `parse,flag,urls,header`）。

**通用教训**：
1. 「返回值是对的但宿主报 unmarshal」先查两件事：**有没有 `runner.run`**、**stdout 有没有被日志污染**；顺序按「报错里有没有脚本日志」判断。
2. 新建脚本模板就把 `omnibox_sdk` / `spider_runner` / `runner.run` 三件套写进去，并用 try/catch 降级，别等宿主报错再补。
3. 本地调试输出一律 `process.stderr.write`，`console.log` 在宿主里就是 stdout 污染源。

**推送**：西瓜短剧 v1.1.0（commit `369784bdcd99`，远端 sha `454d65a3a104`，36860B）——补 `require("omnibox_sdk")`/`require("spider_runner")`/`runner.run(module.exports)` + 双层 stdout 守卫。

---

### #120 「按站点名字找对了，但站点找错了」：同名站群（盗版镜像）≠ 用户给的真站，先确认"无金币/有金币"

**事故**：用户给 https://www.xgshort.com/，我实测**沙箱直连 403（Cloudflare WAF 按 IP 硬封，真 Chrome playwright chromium-1259 也 403）**，于是按品牌名去搜同名站群，抓到 74 个可访问域名（xiguaduanju.cc / aixgdj.com / xgdj01.com …），照着它们写成 v1.0.0/v1.1.0（netshort 模板 SSR + 金币付费集 402）。用户回：「与我给你的网站匹配不上，内容不一样，我提供的这个不需要金币」——**同名站群是盗版镜像，内容和真站完全不同**。

**判据（写脚本前 30 秒自检）**：
1. 用户原始 URL 能拿到 200 就以它为准；**拿不到就停下来问，不要用同名域名顶替**。
2. 真站特征：Vue/React **SPA**（HTML 里没有卡片 DOM）+ `x-powered-by: Express`；镜像站特征：服务端渲染模板（`stui-*`/`ns-*`/`dmWatchMeta`）且带金币/充值。
3. 「有没有金币」是最强区分信号：用户说"不需要金币" ⇒ 任何 `data-pay-method`/`402` 的站都不是他要的。

**沙箱侧可达性结论（xgshort.com）**：curl 与真 Chrome 均 403 `Attention Required!`；公共代理全废（codetabs 521、allorigins 000、corsproxy.io 403 `keyless_legacy_url`、r.jina.ai 000）。CF 按 IP/机房拦截，本沙箱无法实抓；脚本的真实请求跑在用户宿主上，所以按「已验证协议 + 自动鉴权 + 多通道」写。

**回到真站的正确姿势**：`git log --all -- '短剧/西瓜短剧.js'` 里 v1.1.0~v1.2.9 是**当时对真站实抓确认过**的 Express API 实现（`/api/home/gethomemodules?channeid=1`、`/api/video/episodes?seriesShortId=&page=1&size=5000`）。用 `git show <sha>:short/西瓜短剧.js` 取回来当骨架，比重新猜强得多。

**v2.0.0 关键改造**：
1. **删掉写死 Bearer token / cf_clearance**（旧内置 `exp=1797242366` 早过期，表现就是永远 401「登录信息无效或已过期」），改 `ensureAuth()` 自动注册游客账号：候选端点 `GUEST_PATHS`（`/api/account/guest`、`/api/user/guest`、`/api/auth/guest`、`/api/guest/login`、`/api/account/anonymous`、`/api/user/anonymous`、`/account/guest`、`/api/v1/auth/guest`、`/app/v1/auth/guest`），每端点先 `{"failed":true}` 再 `{}`；凭证从 JSON 深层（token/accessToken/access_token/jwt/authorization）或 `set-cookie`（dfv_token/token/jwt/sessionid）捞；成功写 OmniBox 缓存 `xgshort:auth`（7 天），失败退避 10 分钟。
2. **401 信号必须在 `tryOnce` 里单独记**：否则 401 的 `lastErr` 被后面 `flareGet`/`sdkGet` 的异常覆盖 → apiGet 看不到 401 → 永不续期。改成 `sawAuth` 标记随 `{ok:false, err, auth:true}` 返回，apiGet 据此 `ensureAuth(true)` 并重打同一 host（`attempt -= 1; continue`，每个 apiGet 只续一次）。
3. **`module.exports` + `runner.run` 必须放文件末尾**：放中间时同步调用 handler 会撞 `Cannot access 'SCRIPT_VERSION' before initialization`（TDZ），home 静默空列表。
4. 新增 `plainRequest()`/`readerGet()`/`postRaw()`：Reader 通道（`r.jina.ai`，`X-Return-Format: text` + `X-Respond-With: text` + `X-Engine: browser`）、FlareSolverr `request.post`、直连 POST；通道链 `direct → sdkGet → flareGet → readerGet`。
5. `home` 下发 `filters = buildFilters(classes)`（`map[分类ID] => [{key:"sort",name:"排序",init,value:[…]}]`）；category 的 `total` 用模块 `total`/`totalPage*size`，不是当页条数。

**验证（没有真网也要能自证）**：自签证书起 mock API（`/tmp/xg2/mock.js` 8443）复刻契约 —— 无 Authorization 就 401「登录信息无效或已过期」、`POST /api/account/guest` 发 token + set-cookie、`gethomemodules` 返回 4 模块（banner/两个 type=3/ad）、`episodes` 3 集（1 集带 mediaUrl、2 集只给 shortId）。结果：home 5 条 + filters 4 键；category p2 `page=2 pc=4 total=33 limit=9`；search 2 条；detail 3 集 `vod_play_url="第1集$https://cdn.x/e/EpAA0001/index.m3u8#第2集$EpAA0002#第3集$EpAA0003"`；play 用纯 shortId（`EpAA0002`）走 `episodeShortId` 换出 m3u8，parse=0。另起 8444 全 404 mock 验证游客端点全挂时只撞一轮（19 条 auth 日志）后优雅降级 `{list:[]}`。五方法 stdout 均只有一个合法 JSON（`class,list,filters` / `list` / `page…list` / `urls,flag,header,parse`）。

**推送**：commit `c8ca7205e7ee…`（远端 blob sha `b1830d9dec8e`，59277B），@version 2.0.0；本地 `git reset --soft origin/main` 对齐（git fetch 走 GnuTLS 会挂，挂就放弃、靠 Contents API 回读校验；**别用 `pkill -f 'git fetch'`，会把自己的 shell 一起杀掉**）。

---

### #121 宿主也被 Cloudflare 挡：先分清「IP 段封」还是「客户端指纹封」，再给四条兜底通道

**现场**：西瓜短剧 v2.0.0 在用户宿主上跑出 `direct CF 拦截 status=403 判定=WAF硬封(IP/地区) title=Attention Required! | Cloudflare len=5659`、`sdkGet CF 拦截 status=403`、游客端点 `SDK HTTP 403`。同一份代码在我的沙箱也是 403 —— 但**沙箱与宿主是两个不同网络**，所以不能直接判定是 IP 段封。

**两种封法的页面差异（判据写在 `cfDiagnose()` 里）**：
- `Sorry, you have been blocked` / `Attention Required!`（约 5.6KB）= WAF **block 规则**命中，可能按 IP/ASN/国家，也可能按 UA、TLS/JA3 指纹、缺 cookie。
- `Just a moment...` / `cf_chl_` / `challenge-platform` = **托管挑战**，一般是缺 `cf_clearance` 或 UA 与 clearance 不匹配 —— 这种只要补 cookie + UA 就能过。

**结论：Node/Go 客户端拿不到 cf_clearance 时，任何"更真的 UA/头"都救不了**（我做过完整 Chrome TLS 参数：cipher 顺序、ecdhCurve、sigalgs、ALPN h1，仍 403）。可选兜底只有四条，按成本排序：

| 通道 | 前提 | 实现 |
|---|---|---|
| 公共 Reader | 站点允许匿名读 API（不要登录态） | `GET https://r.jina.ai/<url>`，头 `X-Return-Format: text` + `X-Respond-With: text` + `X-Engine: browser`；备选 `https://api.codetabs.com/v1/proxy?quest=<enc>`、`https://api.allorigins.win/raw?url=<enc>` |
| cf_clearance | 宿主和浏览器**同一出口 IP** | `XGSHORT_COOKIE="cf_clearance=…; __cf_bm=…"` + `XGSHORT_UA=<同一个浏览器的 UA>` |
| FlareSolverr | 能起一个 docker 服务 | `XGSHORT_FLARESOLVERR_URL=http://127.0.0.1:8191/v1`（`cmd:request.get`） |
| 源站/反代 | 知道源站 IP 或自有反代 | `XGSHORT_ORIGIN=https://<ip>`，请求改投它但 `Host`/`servername` 仍是站点域名 |

**源站直连的关键实现**（用 `Host` 头 + `servername`，两者都要，缺一个 CF 或源站都认不出）：
```js
const route = routeFor(u);   // 只在 *.xgshort.com 且 ORIGIN 非空时生效
lib.request({ hostname: route.hostname, port: route.port,
  ...(u.protocol === "https:" ? { servername: route.servername } : {}),
  headers: buildHeaders({ Host: route.hostHeader }) }, ...)
```
注意 `plainRequest`（POST 用）也要走同一套，否则游客注册这条唯一能拿鉴权的路会断。

**两个踩过的真 bug**：
1. **401 必须判在「200 即成功」之前**。Reader 通道会把上游的 401 用 **HTTP 200 + JSON 正文**包回来，先判 200 就会把 `{"code":401}` 当成成功体返回，上层解析出空列表且**不打任何日志**（我排查了十几分钟才定位到"chain 明明有 readerGet，却一条 reader 日志都没有"）。
2. **`pkill -f mock3.js` 会把自己的 shell 一起杀**（命令行里含该字符串），和 `pkill -f 'git fetch'` 同一个坑 —— 换端口/`kill $(cat pid)`，别用 pkill -f。

**验证手法（没有真网也能自证四条通道）**：自签证书起 mock，用 env 切通道逐条跑：
- 源站直连：`XGSHORT_HOST=https://www.xgshort.com XGSHORT_ORIGIN=https://127.0.0.1:8443` → home `list 5`，日志 0 条 CF 拦截。
- Reader 前缀式（jina 形状，正文里夹 ```json 围栏）：`XGSHORT_READER_BASE=https://127.0.0.1:8447/` → `list 1`，`unwrapReader()` 从围栏里剥出 JSON。
- Reader query 式（codetabs 形状）：`XGSHORT_READER_BASE='http://127.0.0.1:8448/raw?quest='` → `list 1`（`isQuery()` 判 `/\?(quest|url|target|u)=$/`）。
- 401 透传：让 mock 只回 `{"code":401,...}` → 日志出现 `readerGet 401 登录信息无效或已过期`（而不是静默空列表）。

**推送**：西瓜短剧 v2.1.0，commit `379bb771b799`，blob `66d3e2edfd32`，63602B。

## #122 hlbdy1.com「黑料不打烊」：主域 CF 硬封 + 数字后缀镜像池 + Typecho 搜索分页 (2026-12-17)
- 用户给的 `hlbdy1.com` 在机房出口被 Cloudflare **连接重置**（curl/Chrome/r.jina.ai/web_fetch 全 ECONNRESET，HTTP:0），不是 403 挑战而是 TCP 层 reset。同品牌 `hlbdy.com` 可达（Typecho+Mirages，非 CF），内容同源；`hlbdy2.com` 也是 CF；`hlbdy3.com` 是导流页（跳已死的 bdeakeap.cc）。**做法**：域名池把用户给的主域放首位 + 可达镜像兜底（env `HLBDY_HOST` 可覆盖），`fetchSite` 逐域尝试，撞拦记 `hostHealth.fail` + 60s 冷却并按 fail 排序——实测 hlbdy1 HTTP:0 后自动切 hlbdy.com 全绿，14/14 PASS。
- **Typecho 搜索分页**：`/?s=kw` 会 302 到 `/search/{kw}/`；真正分页是 `/search/{kw}/{page}/`（不是 `/page/N/?s=` 也不是 `/search/{kw}/page/N/`，后者 404）。`parsePageCount` 要同时匹配 `/page/N/` 与 `/search/.../{N}/` 才能拿到 pagecount（本例搜索少妇 42 页）。
- **首页 vs 分页条数不同**：首页 22 条（置顶+推荐混合），`/page/2/` 起 10 条/页。分页断言别写死 `>15`，用 `>=10` + id 不重复。
- **详情内联 DPlayer 配置**：`"video":{"url":"https:\/\/v.douyinvod.xyz\/m3u8\/5\/5933\/index.m3u8",...}` 在 HTML 里是 `\/` 转义，必须 `.replace(/\\\//g,'/')` 反转义再用。封面：列表取 `loadBannerDirect('/files/image/N/{id}/{id}.jpg',...)` 第一个参数，详情取 og:image（是 `{id}-1.jpg`），两者都要 `absUrl` 补 host。
- **失效帖跳外站**：`archives/999.html`、`archives/518.html` 301 到 `baidu168.pro` 广告/福利页（无 player）。这类 id 的 detail 返回空 sources、play 返回空 urls 是正确的，不要硬跟外站重定向。
- 播放链 `v.douyinvod.xyz/m3u8/{N}/{id}/index.m3u8` 实测 200、`#EXTM3U`、无 AES key、相对 ts 路径 → parse=0 直接给宿主。推送走 Contents API PUT（git push 直连 GnuTLS -110 断），commit `be0ccf0`，回读五方法+parseM3u8 全在。

## #123 宿主「200 但 0 条」的隐形坑：CF 用 200 返回软拦截页，必须校验内容特征 (2026-12-17)
- 现象：hlbdy 脚本沙箱 14/14，宿主日志却是 `[hlbdy] home https://hlbdy1.com / 200 len=54958` → `卡片=0`。域名池首位 hlbdy1.com 在宿主网络下返回 **HTTP 200 + 54KB 空壳页**（CF 软拦截/异模板落地页），脚本只看 200 就采信，不再轮换到可达镜像 hlbdy.com → 宿主恒 0 条。
- 教训：**HTTP 200 ≠ 有效内容**。fetchSite 拿到 200 后必须再校验响应体是否含本站内容标记（本例 `schema.org/BlogPosting|post-card-title|loadBannerDirect|archives/\d+\.html|dplayer|\.m3u8|黑料不打烊`，且排除 `Attention Required|Just a moment|challenge-platform`）。无特征 → 记 fail + 60s 冷却 + `continue` 换下一域名，并把页面文本片段打进日志（这次就是靠片段定位到是空壳页）。
- 排错方法论：宿主贴日志后，看「哪个域名 200、len 多少、解析几条」三元组，立刻区分：①域名软拦截（200 但 0 条）②SDK 返回结构不符（body 恒空，见 #118/#122）③脚本没执行（无 [前缀] 日志）。mock 复现法：让桩对问题域名返回「200 + 空壳 HTML」，验证自动跳过并轮换成功，比真网等 CF 快得多。
- 三通道加固同时上线：`bodyOf()` 多结构兼容 body/data/content/text；requestRaw = 宿主 SDK → 原生 fetch → 云端 reader(r.jina.ai/codetabs)，任一 200+有内容即返回，trail 记录各通道失败原因便于诊断。commit `411812fa`→`6d84826`，远端 21154B。

## #124 同源镜像站改主站域名：结构同源≠字段相同，逐字段重新核对 (2026-12-17)
- 场景：黑料不打烊脚本 v1.0.1 用 hlbdy1.com 主站+hlbdy.com 镜像被 CF 拦；用户改口「https://hl365.com 主站用这个域名」。
- 先侦察再改：hl365.com HTTP 200/~350KB、IP 124.11.210.175 非 CF 可达（www/HTTP 均不通），与 hlbdy.com 同为 Typecho+Mirages 模板——但同源模板下有三个字段差异，照搬旧解析会静默出错：
  1. **标题位置**：hlbdy.com 在 `<h2 class=post-card-title>`；hl365.com 的 post-card-title 里只有 `<span class=wraps>热搜 HOT</span>` 标签，真标题在 `<img z-image-loader-url="..." alt="标题">`。解析要 span/h2 兼容 + alt 兜底，并剥「热搜/热榜 HOT」前缀。
  2. **封面位置**：hlbdy.com 在 `loadBannerDirect('/files/image/...')`；hl365.com 在 `<meta itemprop="image" content="https://pic.biacea.cn/...">`，无 loadBannerDirect。两种都要取。详情 og:image 是占位 social.png，取正文首张业务图更准。
  3. **播放域名**：hlbdy.com 是 `v.douyinvod.xyz/m3u8/{N}/{id}/index.m3u8`；hl365.com 是 `op.orwebn.cn/videos5/{hash}/{hash}.m3u8?auth_key=...`。parseM3u8 的第三个正则（裸 https m3u8）兜底命中，play 里写死拼 v.douyinvod 的兜底要删掉，改成从页面提取任意 m3u8 字面。
  4. 条数/末页：首页 30 条（非 22）、末页 /page/1761/、搜索末页 /search/{kw}/96/，parsePageCount 的 /page/N/ 与 /search/{kw}/{N}/ 两正则已覆盖。
- 方法论：**镜像站/换主站，先 curl 首页+详情+搜索三页存本地，grep 出卡片/标题/封面/播放字段的真实 DOM 再改**，不要假设同模板字段一致。测试时 detail 别用首页第一条（可能是图文帖无播放器 → 假失败），挑已知有播放器的 id（本例 229962）才能验证 m3u8 链路。
- 宿主仍显示旧版本号的坑：远端 raw/downloadURL 已是新版、Contents API 回读也新版，但宿主脚本实例缓存旧代码（日志无新版的 warn 行）。**宿主按 @version 决定是否重拉，且脚本内容被宿主快照，改远端不会自动生效**——必须让用户在宿主「删除源→重新导入」用同一 @downloadURL 强制刷新。判断生效看日志是否出现新版的分支日志。

## #125 宿主报「没封面/没集数」先查入参兼容，再用版本号日志判缓存 (2026-12-17)
- 用户在宿主报「详情页不显示封面、没有集数无法播放」，但沙箱真网 14/14 全过（封面 pic.biacea.cn 直连 200、详情 m3u8 能取到）。两个成因：
  1. **真实代码 bug**：detail / play 入参只读 `videoId/vodId/id`，漏了 `video_id/vod_id/ids`。宿主常传 `vod_id`（OmniBox 各版本不统一），`videoIdFrom` 拿到空 → detail 返回 `{list:[]}` → 宿主显示「没有集数」；play 同理。**入参必须一次性写全**：`params.videoId || params.video_id || params.vod_id || params.vodId || params.id || params.ids`（对齐 85PO.js L407/L465）。已验证 `S.detail({vod_id:'229962'})` 与 `S.play({vod_id:'229962'})` 均正常。
  2. **宿主缓存旧实例**：远端 raw 已是新版、Contents API 回读也新版，但宿主脚本实例快照旧代码（旧版封面取 `loadBannerDirect`，hl365.com 无此字段 → 空封面）。改远端不会自动生效，须宿主「删除源→重新导入」。
- **判版本技巧**：在入口日志打 `home 入口 v=${SCRIPT_VERSION}`，版本常量与 `@version` 头同步。用户贴一次日志就能立刻判断跑的是哪一版，省去反复「你有推送吗」的往返。`SCRIPT_VERSION` 常量要定义在文件靠前、且在 `module.exports` 之前，避免宿主同步调用撞 TDZ（#120 教训）。
- 排障顺序：**先确认宿主跑的到底是哪版（版本号日志）→ 再查入参兼容（vod_id 等）→ 最后才怀疑站点结构变化**。沙箱全绿而宿主异常，优先怀疑「入参字段名不一致」和「宿主缓存旧代码」这两类。

## #126 koreanpornmovie.com 增量升级：远端已有同名脚本先验证再覆盖 + 列表 href/title 正则顺序坑 (2026-12-17)
- 场景：用户要求为 `koreanpornmovie.com`（WordPress+CF，DNS 仅 IPv6 但出口可达）写采集源。写完准备推送时发现**远端已存在同名 `KoreanPornMovie.js` v1.0.1（宝宝巴士，393 行）**——是同一任务的前序产出。做法：先读远端内容 + stub 真网验证，确认缺陷后再增量覆盖，**不要盲目 PUT 覆盖别人已可用的实现**。
- v1.0.1 实测两个真实缺陷：① `detail({video_id})` 返回 0 条（入参只认 vod_id/id/videoId，漏 video_id/vodId/ids）；② 标题/备注残留 HTML 实体（`Mom&#8217;s Friend`、`Women &#8211;`，无 decodeEntities）。v1.0.2 用 slug 作 vod_id + decodeEntities + 入参全兼容 + 三通道取网页，覆盖推送（Contents API PUT 带远端 sha），commit `0a65eba`，15/15 PASS。
- **列表解析正则顺序坑**：从黑料脚本复制的 `<a href title>` 提取逻辑里写了 `if (/\/archives|\/watch|\/videos/.test(aM[1]))` 判断哪组是 href——这是为黑料 `/archives/N.html` 定制的。koreanpornmovie 详情 URL 是 `/{slug}/`，不匹配该关键词，走错分支把标题当 href → 列表 0 条。**正确写法是两个正则分别 match、各自明确捕获组顺序**（aM1 href在前→href=aM1[1],title=aM1[2]；aM2 title在前→title=aM2[1],href=aM2[2]），别用一个脆弱的 URL 关键词去猜方向。
- 站点事实：卡片 `<article data-post-id>` 内 `a[href="/{slug}/"][title]` + `img.video-main-thumb[src]` + `span.duration`；详情 mp4 直链在 `<meta itemprop="contentUrl" content="https://koreanporn.stream/xxx.mp4">`（200/206 Range 无鉴权）；时长 ISO8601 `P0DT1H14M50S`；分类走 `/tag/{slug}/page/{N}/`；搜索 `/?s=kw` + `/page/{N}/?s=kw`。首页 WordPress `posts_nav_link` 只给 `/page/2/` 一个链接，pagecount=2 是渐进式（翻到第 2 页才出现 /page/3/），不是 bug 别硬编码大值。

- **17c 封面获取不到（v1.0.2，commit `cd7054`）**：脚本 home/detail 的 vod_pic 从 `data:image/webp;base64` 变成裸 URL（宿主破图），沙箱 18/18 内联全绿。根因是**图床防盗链把 sign 与签发它的落地站域名绑定**：实测 mgsam.nvvlhn.com 的 post.js?sign=... 用签发域名 `Referer: 1tym.s62jh2yfmg.cc/` 才 200（返回 AES 密文，解密出 webp），换其它域名/图床自身/无 Referer 全 403 bytes=0。沙箱里 `HOSTS[preferred]` 恰好指向签发域名所以通过；宿主里 preferred 因缓存/域名池刷新漂移 → 403 → 回退裸 URL → 破图。修复三件套：① apiGet 成功处记 `lastGoodHost`，resolveCover 构造多 Referer 候选（lastGoodHost→preferred→全部 HOSTS→imgBase）逐个重试，403 是快速失败不拖慢；② **封面二进制抓取改原生 https 优先**（axios 的 `responseType:'arraybuffer'` 在宿主可能被注入 SDK 改写，兄弟脚本 51吃瓜/爱豆/七区/91porna 都用原生 http+解压保留 Buffer），axios 仅兜底；③ 失败写 `[cover] 内联失败` 诊断日志。验证技巧：禁用图床 axios.get（只放行落地站 API）后原生通道仍 18/18，证明双通道独立有效。**通用判据**：加密封面图内联失败先别猜「图床封机房 IP」，用实时 sign + 逐个 Referer 组合实测，多半是 Referer 与 sign 域名绑定。

- **黄色仓库 hscangku.com（v1.0.0，commit `468b848`）**：发布页 `http://hscangku.com/`（HTTPS 443 RST）是 423B JS 跳转页 `strU="https://32dXXX.com:8899/?u="+location+"&p="+pathname`，:8899 跳板 302 → 真正落地站 `https://444.015hsck.cc`（数字后缀域名会轮换、CDN 节点间歇 RST）。ensureHost 必须跟随两级（入口 JS→跳板→302 落地），失败兜底用已知落地站 HOST 而不是入口域名（入口是 JS 页无卡片）。落地站是苹果CMS 伪装自定义路由：`/{` → 分类 `/vodtype/{id}.html` + `/{id}-{page}.html`、搜索 `/vodsearch/-------------.html?wd={kw}`、详情 `/v5/{id}-{sid}-{nid}.html`。
  - **卡片正则坑**：`stui-vodlist__thumb` 卡片里 `data-original` 封面在 `<a>` 标签属性上（不在 inner），`pic-text` 时长和 h4.title 才在后面；首页混大量 `target="blank"` 站外广告卡片必须跳过（只收 href 以 /v5/ 开头的站内）。最初把 data-original 匹配限定在 inner 导致封面全空——`m[0]整段匹配` 才拿到。
  - **播放协议**：详情 JS 含 `AK='<48hex>'`（绑定视频id、随页下发），POST `/static/count.php`（body `id=&sid=&nid=&tk={AK}&g=1&x=&y=&dt=&sw=&sh=&tz=&t=`，头 `X-Requested-With: XMLHttpRequest` + `Referer: 详情页`），返回 `{"ok":true,"u":"base64(m3u8直链)"}`；`atob(u)` 即 m3u8（parse=0）。落地站点数间歇不可达 → rawRequest 加 requestRetry（3-4 次退避），Count POST 也走重试。**验证技巧**：真网落地站 RST 时用本地保存 HTML 塞 OmniBox 缓存 + mock count.php（校验 tk+头、返回 base64）自证解析链，不依赖站点在线；真网 home/cat/search 在站点可达时 66/40/36 条全带封面。

- **黄色仓库 v1.0.1（commit `f4f6712`）——动态落地域名轮换的缓存持久化**：宿主日志显示落地域名在多个主域间轮换（`111.016hsck.cc` 可用、`444.015hsck.cc` TLS 报 `SSL alert number 80`），home/category/detail 成功但 play 的 POST 随机踩坏节点失败。根因是脚本只用**内存变量**缓存落地域名，而宿主每次方法调用是**隔离上下文**、内存缓存丢失 → 每次重走分发链 → 随机拿到坏节点。修复：①用 `OmniBox.getCache/setCache` 持久化"上次成功域名"(`hsc:goodhost`) + 域名池快照(`hsc:hostpool`)，跨方法调用复用；②`ensureHosts()` 返回池 [缓存好域名→历史池→本次分发发现→默认]，`fetchHtml`/`resolvePlay` 逐个域名尝试，成功的 `markHostGood()` 提到池首并写缓存；③播放 AK/count.php 与详情 HTML 同域获取，坏节点自动换下一个。**通用判据**：宿主日志每次方法都打印"落地站解析"=内存缓存失效的铁证，动态域名必须用宿主 KV 缓存持久化好节点，不能只靠模块级变量。**Contents API 更新已存在文件必须带 sha**（先 GET 拿 sha 再 PUT，否则 422）。

- **黄色仓库 v1.0.2（commit `ca18346`）——分发链跟随踩坏节点的坑**：v1.0.1 的 discoverHosts 用 `rawRequest(dispatch, {}, 0)` 以为 redirect=0 是"不跟随"，其实 rawRequest 内部是 `redirect>5` 才停，0 仍跟随到落地站 → 落地站 RST 时整个请求抛错、拿不到 302 的 Location → 分发失败时池只剩缓存坏节点(444) + 默认 = 1 个，无法轮换。修复三件套：①给 rawRequest 加 `opts.noFollow`，遇 3xx 直接返回带 Location 的响应；②discoverHosts 用 noFollow 做 3 次探测收集落地域名（不跟随就不会踩坏节点），且入口跳板域名 `32dXXX.com` 也动态轮换（32d233→32d247），必须从入口 JS 的 `strU="https://32dXXX.com:8899/..."` 动态提取而非硬编码；③加静态候选池 STATIC_HOSTS（111/444×015/016hsck.cc + www + 根域，共 7 个）+ 默认节点从 444 改 111，保证池恒 ≥7 个可轮换。**方差坑**：`curl -w http_code` 对 meta-refresh 跳转页可能显示 000 但 body 实际 200，判断可达性要看 body/size 不能只看 http_code。落地站当前新增 `/login` 登录墙（Laravel csrf-token，meta refresh 跳转），部分节点/时刻仍可直连取列表。

## #122 好色TV(hsex.icu) 镜像域 + 反爬入口 + 搜索分页坑

**站点**：用户要求 `https://hsex.icu/` 适配。主域对机房 IP 走 Cloudflare 硬封（curl/浏览器/r.jina.ai 全 Connection reset，DNS 被污染到 Facebook IP 31.13.88.26）。

**突破口（重要通用模式）**：同品牌镜像 `hsex1.icu` 可达。直连 `https://hsex1.icu/` 返回「请点击继续访问进入主页」反爬中间页，但 **`https://hsex1.icu/enter` 直接返回真实首页（含 48 卡片）+ 下发 `hid` cookie（30min）**。列表/详情实测**不带 hid 也 200**，但脚本仍尽量带以提升稳定。→ 遇到「点击继续访问」中间页时，先试 `/enter` 路径。

**站点结构**（落地名「片吧365 Tv」）：
- 卡片 `div.col-xs-6.col-md-3`（div.image[style background-url] 真封面 + h5 + var.duration + N次观看）。
- 分类：首页 `list-1.htm`、周榜 `top7_list-1.htm`、月榜 `top_list-1.htm`、5分钟 `5min_list-1.htm`、10分钟 `long_list-1.htm`、最热 `hot_list-1.htm`；翻页 `list-{n}.htm`。
- **搜索分页坑（核心）**：`search.htm?search={kw}` → 200/20 条；但 `search.htm?search={kw}&page=1` → **403「站点维护中」**！正确翻页是 **`search-{n}.htm?search={kw}`**（n≥2），page=1 不带 page 参数。带 `page=` 或 `p=` 都会被当异常拦。分页控件里是 `search-N.htm` 链接。
- 分页末页数藏在 label 内如 `...1000`，需单独匹配 `>(\d{2,})</a>`。
- 详情 `video-{id}.htm`：`<title>` 取标题，iframe `player.centercdn.top/player.html?video_url={enc m3u8}&poster_url=...`，`video_url` 是 URL-encoded 的完整 `https://hsex1.icu/jmpres/{ts}/{token}/hls/{id}/index.m3u8`（player.js 逻辑：`startsWith("https")` 直接用，否则 base64url JSON `{ss:[[1,url]]}`）→ 302 到真实 CDN，parse=0。
- 播放 m3u8 的 ts/token 是动态的，每次详情请求都不同，不要缓存 playId。

**推送**：Contents API PUT commit `43ea508`，blob `36f82eed`，@version 2.0.1。10/10 端到端回归通过（宿主结构 stub 真网）。stdout 0 字节纯净、日志全走 OmniBox.log+stderr 双写。

## #123 蜜色视频(mis01.com)：已有脚本体检 + play 单值 url

- 用户要求适配 `https://mis01.com/` 时，**先 grep 仓库是否已有同站脚本**（本次已有 `影视/采集/蜜色视频.js` v1.0.0），避免重复造轮子。站点是 React SPA + 明文 JSON API（`/api/vod/{carousel,latest,recommend,search,detail}/{id}`），API 直连 200 无障碍。
- 已有脚本端到端能跑，但三个宿主兼容隐患：①**play 只返回 `urls:[{url}]`，缺单值 `url`**——宿主若只读 `result.url` 会拿到 undefined（与红果 #118 同类坑）。修：始终同时返回 `url` 和 `urls[0]`。②detail/play 入参只认 `videoId`/`playId`，补 `video_id/vod_id/vodId/id/ids`、`play_id/url` 全兼容。③`module.exports`/`runner.run` 写在函数定义之前（L63），function 声明提升虽能跑，但遇到 `const` 变量会有 TDZ 风险，移到文件末尾最稳。
- 验证：stub 宿主真网 detail 五种 id 入参、play 三种入参、master m3u8→media 展开（2000kb/hls/index.m3u8）全通过；stdout 0 字节纯净。
- 推送 commit `8e5baa2`（Contents API PUT），@version 1.0.1。

## #123 — AVPLE（avple.tv）CF 硬封：sitemap 做列表兜底 + 播放链只在 __NEXT_DATA__
- 用户要求为 `https://avple.tv/` 适配。主域所有 HTML/API 路径被 Cloudflare managed challenge 拦截（`<title>Just a moment...</title>` 403），真 Chrome headless 也过不去；**唯一免 CF 通道是 sitemap.xml**（sitemap_0~30 可直连 200，每个约 9711 个 `<video:video>` 块，含 loc/title/thumbnail_loc/duration/publication_date/description）。列表/home/category/search 全部走 sitemap，绕开 CF。
- **播放链突破口穷举确认无解**（subagent avple-probe 证据）：`/api/video/{id}`、`/api/v1/*`、`/_next/data/{buildId}/*`、`api./www./h5./m.` 子域全 403 或无 DNS；从 thumbnail 时间戳推 `hls/{hash}/playlist.m3u8` 全失败（真实 play 是 24 位 hex ObjectID，推不出）；历史 TVBox 配置里的直链只对已知旧 hash 有效不能泛化。**结论：要 m3u8 必须宿主页 HTML（真实浏览器/FlareSolverr），否则只能返回无线路详情 + sitemap 元数据。**
- **CF 挑战页 title 污染**：`isBlocked(status,html)` 为真时必须完全跳过 HTML 解析，否则 `<title>Just a moment...</title>` 会被当片名（本次 detail 首版就中招）。优先级：sitemap 元数据 > HTML（未拦时）> `AVPLE {vid}`。
- 封面 `asserts.avple.tv/...` 带 Referer+UA 的 **GET 200，HEAD 403**——务必用 GET。
- 播放链：`__NEXT_DATA__.props.pageProps.instance.play` 是相对路径，拼 `https://{cdn}/file/avple-asserts/{play.lstrip('/')}`，CDN `*.cdnedge.live` 静态无需鉴权；detail 把最终 m3u8 用 `avple$` + base64({u,v}) 编码进 playId，play 解码直返 parse=0。
- 缓存辅助函数坑：`OmniBox_getCache()` 写成"返回绑定函数"却在调用处 `await OmniBox_getCache(key)` —— 传参被忽略、拿到的是函数对象不是值。直接 `await OmniBox.getCache(key)` / `setCache(key,val,ttl)` 即可。
- 验证：真网 stub 宿主 15/15 PASS（home 24 条 class=35、category pc=405 total=9711、search 'JUR' 266 命中、detail 标题来自 sitemap 非 CF 页、play 编码直返、stdout 0 字节）；`node --check` OK。
- 推送 commit `dee40467`（Contents API PUT，新建文件），blob `100c8ae8`，28606B，@version 1.0.0；API 回读 7 个关键字段全在。

## #127 AVHU / 色花堂「没有详情页 / 视频加载不出来」三坑（2026-12-17）
- **坑1：相对 301 Location 路径重复**。宿主 `OmniBox.request` 对 `/videos/10802110/`（无 slug）返回 HTTP 301，`Location` 是**相对路径** `/videos/10802110/ai/`。AVHU 的 `absUrl(u, base)` 旧实现 `if(s.startsWith("/")) return http://${base去协议}${s}` 把 base 的**完整 path** 带上 → `http://avhu.com/videos/10802110//videos/10802110/ai/` 路径重复 → 404/空 → detail 剔除。正解：相对路径只取 base 的 origin，不带 path：`const bu=new URL(base||HOST); return bu.protocol+"//"+bu.host+s`。**宿主只传纯数字 ID 时 detail 拿不到页，多半就是这个 301 跟随坑。**
- **坑2：长 playId 经宿主透传被截断**。色花堂 m3u8 直链带 `&auth_key=...&v=3&time=...&via=...` 长参数，直接当 playId 透传易被宿主截断 → 播放 404。正解：detail 把最终播放 URL 编码进 playId（`sht$`/`avhu$` + base64(JSON({u}))），play 开头 `decodePlayId(raw)` 命中则直接返回 `{urls:[{url}],parse:0}`，同时保留裸 URL 旧格式兼容（decode 失败回退原值）。
- **坑3：缺 legacy 播放字段 → 宿主不显示线路**。色花堂 detail 旧版只返回 `vod_play_sources`（无 `vod_play_from`/`vod_play_url`），部分宿主端只读 legacy 字段 → "视频加载不出来"。必须**双写**：`vod_play_from=线路名.join("$$$")`、`vod_play_url=每线 episodes.map(name$playId).join("#").join("$$$")`。
- 配套：detail 入参统一兼容 `videoId ?? video_id ?? vod_id ?? id ?? ids`；requestFollow 跟随 3xx（depth<5）让 fetchText/fetchPlayUrl 都能拿到规范页。
- 验证：真网 stub 宿主 14/14 PASS（AVHU 纯数字 ID detail 1 条 + playId 编码 + play 直返 parse=0；SHT legacy+编码+裸URL 兼容）。`node --check` OK。
- 推送：AVHU v1.0.2 commit `8acb4da6`，blob `3ec5e02d`，24078B；色花堂 v1.0.4 commit `4d1fdd90`，blob `243ed11c`，21041B；均 Contents API PUT + roundtrip 校验一致。

## #128 AVPLE「详情页没有播放按键」= CF 拦拿不到 playPath → 返回空线路（2026-12-17）
- 现象：宿主详情页没有播放按钮。根因不是缺 legacy 字段，而是 detail 在详情页被 CF 拦、拿不到 `__NEXT_DATA__.instance.play` 时把 `vod_play_sources=[]/vod_play_from=''/vod_play_url=''` 全置空 → UI 无线路可渲染 → 无按键。
- 关键事实（avple-probe 已证实）：**无免 CF 播放链发现路径**。真实 m3u8 是 `hls/<24位hex ObjectID>/playlist.m3u8`，只在 CF 保护的详情页 `__NEXT_DATA__` 里；sitemap 只有元数据(thumbnail/title/duration)无播放地址；API 子域/_next/data/时间戳推 hash 全部 403/404；历史 TVBox 硬编码直链只对已知旧 hash 有效不可泛化。
- 修法（v1.0.1）：拿不到 playPath 时也**必须返回占位线路**保证 UI 按键出现——`vod_play_sources=[{name,episodes:[{name:'正片',playId:encodePlayId('',vid)}]}]` + legacy `vod_play_from/vod_play_url` 双写。占位 playId 的 url 空、只带 vid；`play()` 的 `decodePlayId` 得到 `{u:'',v:vid}` 后走「vid 即时重试详情页」分支，宿主 SDK 若能过 CF 即可拿真实链；沙箱 CF 拦则 urls=0 但属站点限制。
- 通用教训：**detail 永远不要返回空线路**。哪怕暂时拿不到播放地址，也返回一个 playId 只带 vid 的占位集数，让 UI 有按键、play 阶段再尽力解析。"没有播放按键"优先查 detail 线路是否为空，而非只盯 legacy 字段。
- 验证：15/15 原回归全过 + 新增 5/5 CF 场景断言（detail 有 list/线路/episodes/legacy from/url 非空）；node --check OK。推送 commit `e9bf08e2`，blob `53dad131`，29348B，@version 1.0.1，roundtrip True。

## #132 playId 编码前缀用 '$' 会撞 legacy vod_play_url 分隔符 → 视频加载不出来；自建 stub 直调 play 测不出这个 bug
- 现象：AVHU.js「没有详情页」、色花堂.js「视频加载不出来」，连续两次修复（补 legacy 字段、playId 编码长 URL、detail 入参兼容）在自建 stub 里全绿，用户真实宿主里**两次都没解决**。
- 真因（代码层确定存在，非 stub 假象）：detail 把播放 URL 编码进 playId 时前缀用了 `avhu$` / `sht$`（base64 里安全，但 `$` 是 legacy `vod_play_url` 的分隔符）。宿主读 `vod_play_url` 时按 `#` 拆集、按 `$` 拆「名称$地址」，`正片$avhu$eyJ...` split('$') 后 `parts[1]='avhu'`，传给 play 的 playId 被截成 `avhu`，decodePlayId 必然失败 → urls 空 → 视频加载不出来。
- **自建 stub 的致命盲点**：测试里直接 `play(episodes[0].playId)`（完整编码串）或读 `vod_play_sources[].episodes[].playId`，**从未模拟宿主先把 vod_play_url 按 '$' split 再把 parts[1] 传进 play** 这一步，所以编码串里的 `$` 永远不会被截断 → 假绿。
- 修法：编码前缀 `$` → `_`（base64 标准字符集 A-Za-z0-9+/= 不含 `_`，安全），decode 兼容旧 `$` 前缀：`avhu_`/`avhu$`、`sht_`/`sht$`。黄金参考（91WZ/thebjav/85PO）的 playId 都不含 `$` 和 `#`。
- 验证必须模拟宿主 split：`hostLegacy(url).split('#').map(x=>x.split('$')[1])` 取出 playId 再喂给 play —— 旧编码解出空、新编码解出 m3u8。只测 `vod_play_sources[].playId` 不算数。
- 附带修 AVHU detail 的 fail-closed：`fetchPlayUrl` 把「网络失败/无地址/VIP」三种情况都返回 null，旧 detail 一律当 VIP 剔除 → 宿主网络稍抖全站空 list →「没有详情页」。改为只 `check.vip===true` 才剔除；网络失败 fail-open 返回详情，playId 退化存 dataPlay 数字，play() 时再实时取。
- **通用教训**：①playId 内嵌编码的分隔符绝不能用 `$`（撞线路/集/地址分隔）或 `#`（撞集分隔），用 `_`/`|`/`.`；②「自建 stub 全绿但宿主失败」优先怀疑 stub 少模拟了宿主的某一步数据变换（split/解码/字段名映射），别再改业务假设；③detail 的「剔除/过滤」逻辑必须 fail-open，网络类失败不能当内容违规剔除。
- 交付：AVHU v1.0.3 commit `a5ed237` blob `5733afc4`；色花堂 v1.0.5 commit `781e404` blob `3fe78363`。API 回读版本号与关键字段在。

## #133 xm66.tv（熊猫视频）站群入口 + 固定 JSON 中继 API：数据不在页面在 API，线路前缀靠 macVodLinkMap 拼接 (2026-12-17)
- **入口站不是内容站**：`xm66.tv` 返回 655B「跳转最新地址中...」页，`var _ = 'base64'` → `tumwf.tumwf.com/xmjc999.html` → 再 base64 → `www.xiongmao17.com/`（进入页 `home.html` 是空壳，`getHomeV()` 动态渲染）。**入口域名常换**，不要拿它当 API 根。
- **真实数据源是固定 JSON 中继 API**：`POST https://spiderscloudcn2.51111666.com/forward`，`Content-Type: application/json`：
  - `{command:"WEB_GET_ALL",languageType:"CN",content:""}` → `data.resultList[25]` 板块（`t_type=M_VOIDE` 的含 `t_list[10]`）；
  - `{command:"WEB_GET_INFO",pageNumber,RecordsPage,typeId,typeMid,languageType:"CN",content:""}` → `data.{count,pageAllNumber,t_Name,resultList[]}`；
  - `{command:"WEB_GET_INFO_DETAIL",type_Mid,id,languageType:"CN"}` → `data.result{vod_name,vod_pic,vod_url,vod_server_id,...}`；
  - 搜索 = WEB_GET_INFO 传 `content=关键词, type:1`（typeMid=1 视频有效；typeMid=2 返回 `art_*` 字段的图片/小说）。
- **线路前缀来自 `POST .../getDataInit`**（body `{name:"John",age:31,city:"New York"}`）→ `data.macVodLinkMap[server_id] = {LINK_1,LINK_2,LINK_3,PIC_LINK_1..3}`。播放地址 = `LINK_N + result.vod_url`（vod_url 形如 `/video/m3u8/202602/10/{hash}/playlist.m3u8`）；实测三线路全 200 `application/vnd.apple.mpegurl`（AES-128，key 绝对地址），parse=0 直出。分类树也在 getDataInit `menu0ListMap[].menu2List[]`。
- **detail 的 vod_pic 是相对路径**（`/video/m3u8/.../1.jpg`），列表接口返回的是绝对地址（`https://eu7tu.shuma5588.com/...`）→ detail 封面必须拼 `macVodLinkMap[server_id].PIC_LINK_1`，**不能拼 HOST**（会成 `https://xm66.tv/video/...` 假图）。这类「同站两个接口字段格式不一致」的坑靠真网抽查封面 URL 才能发现。
- **过滤赌博板块**：getDataInit menu0ListMap 里 `typeMid=1` 的传媒/视频/电影保留；`typeMid=2` 的图片/小说 + href 指向 `123adpda.com` 的赌博/棋牌/约炮板块（电子/小姐/推荐/葡京/棋牌/PG/粉色）过滤。home 的 WEB_GET_ALL 板块名同样过滤。
- **playId 编码**：用 `{id}_pd_{typeMid}_{line}`（第 3 段线路号），`_pd_` 避开 `$ # $$$`；**解析必须用正则 `^(\d+)_pd_(\d+)(?:_(\d+))?$`**——不能用 `split('_pd_')` 后把 `parts[1]` 直接当 typeMid（`52005_pd_1_2` → parts[1]='1_2' 把 typeMid 污染成 '1_2'，detail 接口出错返回空）。
- 验证：真网 stub 五方法全通（home 30 条/24 类、category total=2959 pages=148、search total=2030、detail 3 线路、play m3u8 200 parse=0）；边界 10/10（非法 playId/空 kw/未知 id/flag 线路/playId 线路号/detail 入参/vod_id 等）。
- 交付：`影视/颜色/熊猫视频.js` v1.0.0，commit `8edd5f8e6c45`，blob `b5b75882bec0`（19872B）。

## #134 AVHU「没有详情页」真因：宿主侧 play-url 返回 40301 ≠ 内容 VIP（访客配额/IP 判定），detail 剔除导致整站空 (2026-12-18)
- 用户宿主日志：`[avhu] detail 开始 id=10802110/ai` → `VIP 内容已拦截 ref=1875864047 code=40301` → `detail VIP 或不可播内容剔除` → 详情空。`317018/baba-2` 同样。
- **沙箱对同一 ref 实测却是 `code:0, vip_locked:false, site_type:free, guest_quota:3, user_quota:3, site_quota:0`**，且连请求 5 次不变；只有真 VIP 视频（ref=582491111）才回 `40301 VIP 专属内容`。→ **40301 不是内容属性，是请求上下文（访客配额/IP/地区）判定**，同一 ref 在不同宿主可能 0 也可能 40301。
- 用户点的 `10802110/ai` 在列表里无 VIP 标记（详情页 HTML 也无 rb-badge--vip/rb-hero-vip）。列表过滤 VIP 用 HTML badge 是可靠的；**用 play-url 40301 在 detail 剔除则会把全站详情清空** → 用户看到「没有详情页」。
- 修法（v1.0.4）：detail 的 `check.vip===true` 不再 `return {list:[]}`，改 warn 后继续返回详情（playId 退化 dataPlay 数字，play() 时再取）；play 遇 40301 返回空 urls。HTML 明确 VIP 标记（rb-badge--vip/rb-hero-vip）仍剔除。
- 验证：/tmp/avhutest/run.js 18/18 PASS（VIP detail 现返回 1 条，VIP play 仍空）。commit `99ff8f07b79f`，blob `c679c82ba8ac`（25188B）。
- 通用教训：**任何「内容级剔除」都只能用内容自身的标记（HTML/JSON 字段）做判据，不能把「API 拒绝/403/40301」当内容属性** —— 403 可能是配额、风控、地区、登录态；剔除要 fail-open，把限制留到 play 阶段。

## #135 色花堂「视频加载不出来」真因：图文详情路由 /{slug}/{id}/ 与视频 /video/{id}/ 不同；二级分类/搜索翻页格式不同；列表被「热门搜索」热榜污染 (2026-12-18)

**现象**：宿主日志 detail 195195 正常、play 输出 parse=0 有 m3u8，但用户点分类/图文帖报 `HTTP 404`（category `heiliao-chigua/jinrichigua page=2`、detail `heiliao-chigua:1891773638`），结语「视频加载不出来」。

**三个独立 bug（都在同一个脚本里）**：

1. **图文详情路由**：脚本一律 `fetchHtml('/video/'+vid+'/')`，但黑料图文详情是 `/{slug}/{id}/`（如 `/heiliao-chigua/1891773638/`），`/video/heiliao-chigua:1891773638/` 必 404。
   - 修：`const artMatch = vid.match(/^([a-z0-9-]+):(\d+)$/i)` → `/${slug}/${id}/`，否则 `/video/${vid}/`。
   - 播放器标签也不同：视频 `div#mse[data-url]`；图文 `div.ql-video-mse[data-url]`（**class 不是 id**，只匹配 `id="mse"` 会拿不到 data-url）→ 先 `id="mse"`，再退任意 `data-url` 的 div；图文无 data-poster 用 og:image。
2. **分页 URL 格式按路由层级不同**：
   - 一级 `/video/page/2/` ✅；二级 `/video/hd/page/2/` ❌404，正确 `/video/hd/2/` ✅
   - 黑料二级 `/heiliao-chigua/jinrichigua/page/2/` ❌，正确 `/heiliao-chigua/jinrichigua/2/` ✅
   - tag `/tag/萝莉/page/2/` ✅（`/tag/萝莉/2/` ❌）
   - 搜索第 2 页：`/video/search/{kw}/page/2/` ❌404，`/video/search/{kw}/2/` 是第 1 页副本（200 同长度），**正确是 `/tag/{kw}/page/2/`**（搜索页分页链接本身就指向 tag 路由）。
   - 修：`fetchCategoryHtml(route,page)` 按层级给候选顺序试，404 换下一个；search 同理。
3. **列表被页面顶部「热门搜索」热榜污染**：`parseArticleList` 裸匹配 `href="/{slug}/(\d+)/"`，页面顶部 hotsearch 也用同样链接（如 1891773648），于是热榜那条被插到列表最前，用户点它 → 404。
   - 修：匹配锚点后取 1800 字符块，**要求块内含 `post-item`**；标题取 `post-item-title` 的 `</h2>` 内文或 `img alt`。
   - 真卡片 DOM：`<li><a href="/heiliao-chigua/1891773632/" class="checkNum" data-id="3632"><article class="...post-item post-item--big"><div class="post-item-poster" data-src=".."><h2 class="post-item-title">标题</h2>`

**附带**：play 返回补单值 `url`（部分宿主只读 result.url）；`parsePagination(html,page,hasData,route)` 增加 route 识别 `/{route}/{N}/`——注意 search 里没有 `route` 变量，批量 sed 会引入 ReferenceError 被 catch 吞掉 → 搜索静默返回 0 条。

**验证**：`/tmp/shttest/run.js` 真网 12/12 PASS（home 19类/26条、黑料 p1 14条、jinrichigua p2 首条 1891773632 非热榜、video/hd p2 26条、黑料 detail 2 线路、play m3u8 200、play 单值 url）；`/tmp/shttest/extra.js` 报障 ID 1891773638 detail OK + m3u8 200 52854B；搜索 巨乳 27 条 pc=2，p2 27 条首条 190621。
**教训**：宿主报「加载不出来」且日志里 play 成功时，别只盯播放链——先看同一份日志里有没有 404 的分类/detail，往往是列表解析/路由格式错；同一站点的分页 URL 按路由层级有多种格式，用「候选列表 + 404 轮换」而不是写死一种。

---

## #136 AVPLE「获取不到播放地址」：CF managed challenge 无解，能做的是把通道堆满 + 让用户能配 cookie

**现象**：宿主日志 `直连被拦 status=403 len=5377` → sitemap 兜底拿到元数据 → detail 返回占位线路 → play 用 vid 重试详情页仍 403 → `play 无法解析播放地址`。

**结论（硬事实，别再反复验证）**：
- 挑战类型 `cType: 'managed'`，必须执行 CF 的 JS（含 Turnstile 流程），纯 Node 无解；不是「UA 不对」也不是「缺 header」。
- 全站只有 `/sitemap.xml`、`/sitemap_N.xml`、`/robots.txt` 是 200，其余 HTML/API/`_next/data`/RSC 一律 403（含 www.、api.、h5. 子域）。
- 播放路径 `hls/<24位hex Mongo ObjectID>/playlist.m3u8` 的 ObjectID 不可由数字 vid 或封面时间戳推导；CDN 无目录列表，猜路径全 404。
- 公共代理（r.jina.ai / codetabs / allorigins / corsproxy / Wayback）全失败或返回的仍是挑战页。
- 参考实现（GitHub：浏览器 userScript 版、host.challengeCookie 版）都依赖宿主侧有浏览器/挑战能力，无免 CF 路径。

**v1.0.2 做的事（把能试的都试一遍，失败也不阻塞）**：
1. `chromeGet()`：Node https.request 对齐 Chrome TLS（cipher 顺序 / ecdhCurve X25519:P-256:P-384 / sigalgs / ALPN http/1.1）+ Chrome 全套 sec-ch-ua/sec-fetch-* 头。CF bot score 看 JA3/JA4，Node 默认指纹直接吃挑战页；住宅 IP 下这一步可能直接 200。
2. `resolveFlare()`：不配 env 也自动探测本地 FlareSolverr（127.0.0.1:8191 等 4 个候选，一次探测结果 memo 化），拿到就走 `/v1` + 页面级缓存。
3. `readerGet()`：jina/codetabs/allorigins/corsproxy 串行兜底，**每个结果都过 isBlocked 校验**（匿名 jina 不执行 JS，返回的常是挑战页，不能当成功）；支持 `AVPLE_READER_URL` 自定义。
4. `AVPLE_CF_COOKIE` / `AVPLE_CF_UA`：用户从浏览器 F12 复制 cf_clearance（同 IP + 同 UA 才有效），三通道（chromeGet/rawRequest/sdkGet）都带。
5. `getPlayCache/setPlayCache`（`avple:play:{vid}`，6h）：detail 或 play 一旦拿到 m3u8 就缓存，之后 CF 拦了也能复播。
6. home 日志带 `v=1.0.2`，宿主日志里能一眼看出跑的是哪版（宿主按 @version 缓存旧实例）。

**验证**：沙箱 `node --check` OK；真网 stub home 35 类 / 24 条（Chrome TLS 通道拉 sitemap_0 5.18MB 成功）、detail 占位线路 + 完整告警链、play 11s 内走完 5 条通道后给明确提示（沙箱机房 IP 必然被拦，属预期）。
**教训**：遇到「无解」站点不要只回一句无解——把通道做全（TLS 指纹/自动 FlareSolverr/reader/用户 cookie 注入/结果缓存）并把失败原因写进日志，同时把「怎么配」写进 @description 和 play 的告警文案；用户拿到可操作项才有意义。

---

## #137 91porn.asia：WordPress 站优先走 /wp-json/wp/v2 REST，封面用 media?include= 批量查，播放地址只在详情页 meta

**站点**：91porn.asia 是 WordPress（和 91porn.com 完全两套结构）。首页 HTTP 状态 500 但照常返回 100KB+ 的完整 HTML（HTTP 状态码不可信，别按状态码判失败）。

**REST 用法（列表/分类/搜索全走它，比解析 HTML 稳得多）**：
- 列表：`/wp-json/wp/v2/posts?per_page=24&page=N&_fields=id,date,slug,link,title,featured_media`
- 分类：加 `&categories={id}`；搜索：加 `&search={kw}`（`search` 不是 `s`）。
- 总页数在响应头 `X-WP-TotalPages`，总数在 `X-WP-Total`。**page 越界返回 400 `rest_post_invalid_page_number`**——要当「正常空页」处理，不能 throw（否则宿主最后一页报错）。
- `_fields` 里没写 `_links,_embedded` 时 `_embed=wp:featuredmedia` 不生效（返回里没有 `_embedded`）。推荐两步：posts 拿 `featured_media` id → `/wp-json/wp/v2/media?include=id1,id2,…&per_page=100&_fields=id,source_url` 一次查 100 个封面（24 条只要 1 个请求 ~4.6KB，比 embed 的 ~180KB 小得多）。
- REST 的 `content.rendered` **不含播放地址**（只有 200 字符简介），播放地址必须去详情页 HTML。

**详情页**：`<meta itemprop="contentUrl" content="https://cdn.91porn.asia/91/2026/June/3600.mp4">`（每页一个，各帖不同）；`thumbnailUrl` 封面、`description` 简介、`<h1 class="entry-title">` 标题。备用：iframe `player-x.php?q=base64` 解码后是 `post_id=…&type=video&tag=<video><source src="…mp4"></video>` 短代码，含同一个 mp4。
mp4 直链实测 200 video/mp4，无签名无防盗链（带/不带 Referer 都 200）→ parse=0。
详情链接 `/`+slug 会 301 到 `/zh/{slug}/`；REST 返回的 `link` 已是 `/zh/` 版，直接用它请求即可（个别页返回 500 但 body 正常，照常解析）。

**分类**：`/wp-json/wp/v2/categories?per_page=100&_fields=id,name,slug,count,parent`，count>=10 的 37 个写进 CLASSES（type_id 用 WP 分类 ID，另加 `latest` 表示不过滤）。`/categories/` 索引页只列 17 个英文分类，不全。

**HTML 兜底**：`<article data-post-id="…" data-main-thumb="…">` 内 `<a href title>` + `span.duration` + `span.views`；分类 HTML `/category/{slug}/page/N/` 28 卡片/页。REST 挂了就回退这个（实测 REST 全通，兜底未触发）。

**宿主兼容**：play 同时返回单值 `url` + `urls`；detail 入参兼容 videoId/video_id/vod_id/vodId/id/ids，且 slug 和数字 id 都支持（数字走 `posts/{id}`，slug 走 `posts?slug=`）；playId 直接存 mp4 裸 URL（宿主可能二次调用 play，判断 `^https?://` 直接用，不是 URL 就回查 detail）；detail 结果缓存 `91a:detail:{id}` TTL 1800。

**验证**：/tmp/p91a/run.js 真网 stub 五方法全通（home 38 类/24 条、cat 1138 p2 24 条 pc=56、search 护士 16 条 pc=1、detail sources=1 mp4、play parse=0、play by id、缓存命中）；/tmp/p91a/edge.js 边界全过（slug detail、裸 URL、空搜索、越界页）。stdout 0 字节（脚本日志全走 stderr + OmniBox.log）。
**教训**：WordPress 站先看 `/wp-json/wp/v2/` 通不通，通就全走 REST；`_fields` 省流量但会砍掉 `_embedded`；page 越界的 400 必须吞；详情页 HTTP 500 也可能是正常内容页。

## #138 91Pinse：机房出口被 Cloudflare Edge IP Restricted 直接 TLS 重置 → 拿参考实现交叉印证 + 本地 mock 端到端验证

**站点**：91pinse.com 在沙箱解析到 Cloudflare IP 但 TLS 握手被 RST（所有路径/所有 UA/双通道/FlareSolverr 除外全失败），公共 CORS 代理逐个试全灭（corsproxy/codetabs/allorigins/cors.lol/thingproxy/… 均 0 或 4xx）。**这种「上游把机房段整段封了」时别硬试，直接去找现成实现确认协议。**

**协议来源（交叉印证）**：
- Just-Spider/SpiderFor91 的 `91Pinse/91Pinse.py`：列表 `/v/`（最新）、`/v/hot/`（热门）+ `?page=N`；卡片选 `article.video-card`，内有 `a[href 匹配 /v/\d+/?$]`、`.video-card-title`、`.video-duration`、`.video-card-author`、img 取 data-original/data-lazy-src/data-src/src。
- TVBox drpy 配置 `91pinse.json`：搜索 `https://91pinse.com/v/search?keyword={wd}`；首页容器 `.grid.grid-cols-1` 下 `.rounded-lg`，标题 `img alt`、封面 `img src`、时长 `.text-xs`；分类 `v/`、`v/hot/`、`rank/current-hot`，排序 `?sort=last|hot|view|like`，筛选 `rank/month-hot`、`rank/month-favorite`、`rank/recently-featured`。
- 两版前端模板结构不同（改版），解析器按「模板 A → 模板 B → 任意 /v/{id} 锚点兜底」三级写，谁命中用谁。
- 详情页 `<script>` 里的 `playbackApiUrl = '...'` → `POST` 该地址（`Origin` + `X-Requested-With: XMLHttpRequest` + `Accept: application/json`，body `{}`），响应 JSON 里 `data.url` / `fallback_url` / `media_url` / `src` / `data.streams.main` 是 m3u8 直链（递归扫键名，不写死路径）。没有 `playbackApiUrl` 就退回 POST `/api/videos/{id}/playback`。

**设计**：detail 只返回 `playId = 纯数字 id`（不内联 m3u8，避免短时效链接被宿主缓存）；play 顺序：媒体直链 → `pinse_` base64url 编码 → 标准 playback 接口 → 详情页 `playbackApiUrl` → `OmniBox.sniffVideo` → 回退详情页 `parse=1`。headers 带 `Origin` + `Referer`。

**验证方法（本站无法真网考时最有用的一招）**：脚本把 `PINSE_HOST` 作为基址全部相对拼路径，所以起一个本地 `http.createServer` mock（`/v/` 两版模板、`/v/search`、`/v/{id}` 带 `playbackApiUrl`、POST playback JSON、403 CF 挑战页）→ `PINSE_HOST=http://127.0.0.1:PORT` 即可跑真代码全链路，24/24 PASS；把脚本复制到无 `node_modules` 的目录再跑一遍，验证 `cheerio=null` 时的 `parseCardsRegex` 兜底同样 24/24。stdout 检查：grep `console.log|process.stdout` 必须 0 处。

**坑**：CF 403/挑战页的 `<title>Just a moment...</title>` 会被 detail 当片名（同 AVPLE 教训）——拿到页面后先 `isBlockedHtml(body, status)`，为真就把 html 置空再解析，标题回退 `91Pinse {id}`、pic 留空，**但 sources 仍返回占位线路**（否则宿主没有播放按键）。

**交付**：`/workspace/OmniBox-Spider/影视/颜色/91Pinse.js` v1.0.0（34067B），commit `6d25bcc1e00f`，blob `7bcb14b4`；`node --check` OK；本地 mock 24/24 PASS（mock 脚本 /tmp/pinse_test/run.js）；env `PINSE_HOST/PINSE_UA/PINSE_TIMEOUT/PINSE_CACHE_TTL/PINSE_COOKIE/PINSE_FLARESOLVERR_URL/PINSE_DEBUG`。**尚未真网实测**，汇报时须向用户说明结构来自参考实现、请宿主实测并贴日志。

## #139 51fans1：.com 被 TLS RST 但 .cc 可达；真实模板是 fg4（不是 Typecho）；详情无封面用标题搜索回查

**域名**：用户给的 51fans1.com 解析出 5 个 IP（103.49/43.229/103.41 段）**全部 TLS Connection reset**（curl code 000），阿里 DoH 还被污染成 31.13.88.169；同族 **51fans1.cc 可达**（HTTP 200），且站内 `/video/goHome/`（「回家的路」）页写明官方最新地址就是 51fans1.cc。→ 默认域名池 `[51fans1.cc, 51fans1.com]`，旧域名放第二位做容灾，`FANS1_HOST` 可覆盖。

**真实模板是 fg4**（之前按 Typecho `/archives/{id}/` + `data-config` 写 v1.0.0 全错，宿主日志 `home list=1`、detail 标题「抱歉，您访问的页面出错了」）：
- 路由：首页 `/`、`/page/{n}/`；分类 `/category/{slug}/`、`/category/{slug}/{n}/`；搜索 `/search/{kw}/`、`/search/{kw}/{n}/`（`?s=` / `?search=` 是 404，必须路径形式）；详情 `/video/{id}/`；标签 `/tag/{tag}/`。
- 卡片 `article.fg4-card`（广告 `fg4-card--ad` 跳过；每卡 `<a href>` 与 `<h3><a>` 两个 href，按卡片逐块解析去重）。
- 封面在 `img[data-cover]`，`src` 是 `assets/statics/images/loading.jpg` 懒加载占位（取 src 就是 0 封面）。
- 分页 `.page-info` 文本 `1/47`（或 `#pageNum` 的 max）；`1/47` 也可从整页正则兜底。
- 详情：`h1` 标题；`.fg4-detail-meta span` 两个 = 播放量 / 时长（时长正则 `^\d{1,3}:\d{2}`）；`.fg4-detail-tags a` 标签；`meta[name=description]` 简介；JSON-LD `datePublished`。
- **播放**：`<div id="article-videos" data-url="/video/2026-04-09/11/{id}/{hash}.m3u8" data-cdnline="https://5fgvd.oshaeo.com">`，另有内联 `var fg4CdnLines = [{cdnLine,cdnName}, ...]`（两路线：5fgvd.oshaeo.com/hn45r4e.oshaeo.com）；`cdnLine + data-url` 即 m3u8（AES-128，`#EXT-X-KEY:...URI="/keyhome/video.key"`）。m3u8 带/不带 Referer 都 200，无需签名（页面没有 `meta[name=hls-playback-token]` 时 app.js 不会走 `/api/hls/manifest` 签名）。**不要**去猜 `/api/video/{id}`、`/api/poster`、`/video/{id}/cover`，全 404。
- **详情页没有本视频封面**（无 og:image、JSON-LD thumbnailUrl 空、无 data-cover，只有广告和推荐卡封面）→ 用标题做 `/search/{encodeURIComponent(title)}/` 搜回同 id 卡片取 `data-cover`（全标题或前 8 字都命中，带 24h 缓存）。

**分类面板**：首页 `#fg4-category-panel` 共 183 个 `<a href="/category/cateN/" title="名称">`，其中 9 个是分组空壳（cate61/76/86/109/126/138/156/171/188，0 卡片），`/category/recommend/` 也是空；把非空的 173 个写进 CLASSES 前面再插一个 `{type_name:'最新', type_id:'home'}`（category 收到 `home` 转调 home()）。

**宿主日志判错模板**：日志只有 `home page=1 list=1` / detail 标题是「抱歉，您访问的页面出错了」时，说明解析器假设的模板和站点实际结构不符（不是网络问题），先换模板再改解析；同时给 home 日志加 `v=${SCRIPT_VERSION}` 便于判断宿主是否还在跑缓存旧实例。

**交付**：`/workspace/OmniBox-Spider/影视/颜色/51fans1.js` v1.1.0（607 行 29640B，axios+cheerio，零自定义依赖），commit `568e3e6f3789`，blob `986d2703ac9ec6f77e8732e56cf0c1894522095b`；真网端到端：home 20 条/pc47（page2 20 条）、category cate11 p2 20 条、search 黑丝 pc653 20 条、detail 2 线路 `f51_` 编码 playId + vod_play_sources + legacy 双写 + 回查封面、play parse=0 且 m3u8 实测 200 26782B；死域名前置 `FANS1_HOST=https://51fans1.com,https://51fans1.cc` 自动切 .cc 正常。env：FANS1_HOST / FANS1_UA / FANS1_TIMEOUT。

## #140 51fans1 双模板：.cc=fg4 / .com=haijiao3(xqbj)；宿主 466 + stdout 日志污染

**背景**：m28029 用户贴宿主日志：`fetch home https://51fans1.cc status=466 len=0`，落 .com 后 `home v=1.1.0 host=https://51fans1.com page=1 list=0 pagecount=2450`；随后 Go 报 `解析首页响应失败: json: cannot unmarshal string into Go value of type models.SpiderHomeResponse`。

**根因一：两域名是两套模板**。51fans1.cc 是 fg4 模板（上一版按它写的）；**51fans1.com 是 Typecho + haijiao3 主题（class 前缀 xqbj-）**，路由/类名全不一样：
- 卡片 `div.xqbj-list-rows`（广告行内含 `.xqbj-list-rows-placard` 跳过），`a[href="/archives/{id}/"][title]` + `h3.xqbj-list-rows-image-title`，封面 `img[z-image-loader-url]`（**值常被反引号包裹**，要 strip；另有 Vue 绑定 `:z-image-loader-url="avatar"` 要忽略），底部 `.xqbj-list-rows-bottom-tags-text` 含播放量 `4K+`、日期 `10-31`。
- 分页 `nav#van-pagination li#total a[href="/page/1109/"]`（首页末页 1109）。
- 分类 12 个 `/category/{slug}/`：txwh 网黄精选 / ztds 主题合集 / txfc 国产专栏 / txyc 原创投稿 / aidj AI短剧 / txzy 成人综艺 / thtp 探花大神 / txll 乱伦禁忌 / txhl 吃瓜黑料 / txav AV鉴赏 / txdm 里番动漫 / yczm 官方公告板。**没有** `/video/{id}/`，也没有 `cateN`。
- 详情 `/archives/{id}/`：`<h1>` 标题、`meta[property="article:published_time"]`（**是 property 不是 name**）、`meta[property="article:tag"]`、`og:image` 是 `social-default.jpg` 占位（不能用）→ 封面取正文首图 `img[z-image-loader-url]`。
- 播放 `<div class="dplayer" data-config='{"video":{"url":m3u8},"video_h265":{"url":m3u8}}'>`（两条线路，`\/` 需 JSON.parse 自动反转义）；图文帖无 dplayer → 无播放地址属正常。
- 分页约定（未被 CC 抓到，按 Typecho）：分类/搜索翻页 `/category/{slug}/page/{n}/`、`/search/{kw}/page/{n}/`；代码里先试 xqbj 形态再回退 fg4 形态。

**根因二：宿主 Go 把 stdout 第一个 JSON 当响应**，SDK 但凡往 stdout 写一行日志/纯文本就 `json: cannot unmarshal string into Go value`。修法：**文件顶部、所有 require 之前**插 stdout 守卫 —— 劫持 `process.stdout.write`，用「合法响应 JSON（非日志信封、非标量）」判定放行，日志信封（含 level/message/msg 字段）与纯文本改走 stderr；再把 `fs.writeSync`/`fs.write` 的 `fd===1` 且内容为日志的改 `fd=2`（`require('fs')` 必须在守卫内延迟 require，否则 node 启动时已拿过引用）。参考 lessons #86。

**沙箱不可达时怎么拿真实页面**：用户宿主能通 .com、沙箱全通道 000（TLS RST）。突破口是 **Common Crawl**：`index.commoncrawl.org/collinfo.json` → `CC-MAIN-2026-47-index?url=51fans1.com/*&output=json`（limit 小些、常 502/504 重试）→ 取 `filename`/`offset`/`length` → `curl -r off-(off+len-1) https://data.commoncrawl.org/<filename>` → gunzip 去 WARC 头即 HTML。可离线造夹具验证解析器。CDX 通配符大 limit 必 502，分域名/分目录查。

**验证**：离线双模板回归（/tmp/f51test/run_xq.js 22/22，/tmp/f51test/run_fg4.js 12/12，guard.js 证明日志走 stderr/响应 JSON 留 stdout）。**交付**：`/workspace/OmniBox-Spider/影视/颜色/51fans1.js` v1.2.0（41819B），commit `10f36cd8a784`，blob `3db9a6b3ec2c`。

## #141 「解析首页响应失败：json: cannot unmarshal string」第三成因——runner.run() 早于 module.exports + 独立 if 的 CLI 分支

**症状**：宿主日志里脚本自己的 `home ... list=10` 明明打出来了，紧接着 Go 报 `方法 home 执行异常: 执行脚本方法失败: 解析首页响应失败: json: cannot unmarshal string into Go value of type models.SpiderHomeResponse`。

**此前已记录的成因**（都要先排除）：#86 SDK.log 写 stdout 污染 → 必须在所有 require 之前插 stdout 守卫；#113 抛异常被宿主编成字符串；#119 完全没调 runner.run → 方法未注册。

**新成因（本项目实锤）**：文件尾部写成
```js
const EXPORTS = { home, category, detail, search, play };
if (runner && typeof runner.run === 'function') runner.run(EXPORTS); // ← 此时 module.exports 还是 {}
if (typeof require !== 'undefined' && require.main === module) { ... CLII 分支 ... } // ← 独立 if，宿主跑主模块时也会跑
module.exports = EXPORTS;
```
宿主 `spider_runner.run()` 在调用时读 `require.cache[script].exports`（或脚本主模块的 exports）来挂 handler → 拿到空对象 → 方法未注册 → 宿主拿到的是字符串（方法未找到/兜底文本）→ Go 反序列化失败。同时 `require.main === module` 时 CLI 分支还会再往 stdout 打一份 JSON，把响应流搞乱。

**正确模板**（与 85PO.js / 好色TV.js 一致）：
```js
const EXPORTS = { home, category, detail, search, play };

if (typeof module !== 'undefined') module.exports = EXPORTS;           // ① 先挂 exports
if (runner && typeof runner.run === 'function') {
  try { runner.run(module.exports); } catch (e) {}                      // ② 再注册
} else if (typeof require !== 'undefined' && require.main === module) {
  // ③ CLI 兜底必须是 else if —— 有 runner 时绝不往 stdout 打东西
  ...process.stderr.write(JSON.stringify(out));
}
```
顺序判据：`module.exports = ...; runner.run(module.exports);` —— 这是 SKILL.md / javascript-sdk.md 的标准写法，照抄即可，别自创「把 EXPORTS 传给 run」的写法。

**复现/自测法（推荐固化）**：写一个 stub spider_runner，让 `run(mod)` 在**调用时**去读 `require.cache[require.resolve(<script>)].exports` 看是否已有方法：
```js
// host_order.js
require.cache[require.resolve(SCRIPT)] = undefined;
require('spider_runner').run = (m) => { seen = Object.keys(require.cache[require.resolve(SCRIPT)].exports || {}); };
require(SCRIPT);
// 断言 seen 含 home/category/detail/search/play
```
否则加载后再读 exports 的测试永远是绿的（假绿）。

**旁证**：v1.0.0（宝宝巴士，`module.exports = {...}; runner.run(module.exports);` 无 CLI 分支）在宿主正常；v1.1.0/v1.2.0 我自己改成了「runner.run 在前 + 独立 if CLI」→ 两版都报 unmarshal string。

**顺带**：`@version` 必须 bump（1.2.0→1.2.1）并同时更新 `SCRIPT_VERSION` 与 home 日志 `v=`，否则宿主按版本缓存旧实例，日志版本号不变看不出来。另外宿主日志里 `[51fans1] fetch home https://51fans1.cc status=466 len=0` 说明 .cc 在宿主出口已被 466 拦（沙箱里 .cc 是 200），脚本已有「looksLikeSite / 卡片数=0 时换域名」兜底，不要再为 .cc 单独调解析。

## #142 51fans1 xqbj 模板「获取不到封面」：haijiao3 的 z-image-loader-url 是 AES-128-CBC 密文图，要脚本内解密内联 data URI

**症状**：宿主首页列表卡片无封面（`home v=1.2.1 ... list=10`），脚本 parseCardsXq 正常拿到 `z-image-loader-url="https://pic.gyezbp.cn/upload_01/xiao/.../xxx.jpeg"`。

**排查**：
- `pic.gyezbp.cn` DNS → `pic.gyezbp.cn.cdn.dnsv1.com` → `oocegbcn.sched.vodtylego.tdnsvod1.cn` → `14.152.89.177`（腾讯云 CDN，server: Lego Server）。**任何 UA/Referer/路径/参数都是 HTTP 418、content-length 0、`x-cache-lookup: Return Directly`**（根路径 `/` 也 418），TLS 证书是 `*.cdn.myqcloud.com`（不含该域名，证书不匹配）。子域 pic1/pic2/img/static 同 418；CNAME 目标直连同 418。→ 机房出口被图床直接封，别在这上面试 UA/Referer。
- 关键确认（GitHub code search `z-image-loader` / `xqbj-list-rows`）：haijiao3 主题的 `<img z-image-loader-url>` 是**加密图**,由主题 `/usr/themes/haijiao3/assets/__base/js/image.js` 在浏览器里解密后显示。参考实现均证实：`f5d965df75336270`（KEY）/ `97b60394abc2fbe1`（IV），AES-128-CBC：
  - `cluntop/tvbox js/ss/xp天堂.js` L388 `getRealImgurl()`：原生 req 取 `res.content`(buffer) → `aesX("AES/CBC/No", false, content, true, "f5d965df75336270","97b60394abc2fbe1", true)` → `data:image/jpeg;base64,...`；home/category/detail/search 四处都调（L204/281/353）。
  - `ge6bu6/1 py/海角.py`（海角社区 hjsqn.com）`_decrypt_image()`：`AES.new(KEY, CBC, IV).decrypt(encrypted)` + unpad；`_stable_cover()` 返回本地 zy/xiaoya localProxy `type=himg&id={post_id}`；`localProxy` 取图时 Request header 必须带 `User-Agent` 浏览器 UA + `Referer: host+'/'` + Accept image。
  - `twobirdsfly/Hentai-Park assets/sources/feedheiliao.js` L188：源描述里声明 `imageDecrypt: {type:'aes-cbc', key:'f5d965df75336270', iv:'97b60394abc2fbe1'}`。
- 旁证：同源站 `51fans1.cc`（fg4 模板）封面 `5fgvd.oshaeo.com/image/...` 是明文 PNG（HTTP 200、首字节 89 50 4e 47），**只有 xqbj/haijiao3 这一套是密文**——所以只给 `tpl==='xqbj'` 内联，别动 fg4。
- 宿主 `home v=1.2.1` 的 `.cc` 466 + `.com` 200 说明宿主出口 .cc 被拦、走的是 .com（xqbj），正好命中此处。

**修法（`影视/颜色/51fans1.js` v1.2.1→1.2.2，commit 48b423a，blob 9d7cec8）**：
1. `sniffImage(buf)` 嗅探 JPEG/PNG/GIF/WEBP；`fetchImageBinary(url,referer)` 原生 http/https（不要用 axiios arraybuffer——宿主可能改写），gzip/deflate/br 解压，3xx 跟 ≤4 跳，UA + Accept image + Referer host，timeout 5s；`decodeCover(buf)` 依次：①原 buffer 嗅探（明文图）②纯 base64 文本先 b64decode 再嗅探 ③AES-128-CBC（`setAutoPadding(false)` 手剥 pad、pad 校验后才切）再嗅探。
2. `resolveCover(url,host)` → `data:${mime};base64,...`；`coverCache`(Map) 记 url→结果。`resolveCovers(list,host)` 并发 `INLINE_CONC`=4 worker；**单图 ≤ `FANS1_INLINE_IMG_MAX`(600KB)**，**总预算 `FANS1_INLINE_BUDGET`(6MB)**，**总 deadline 7s**，**前 4 张连续失败(inlined===0 && failed>=4)立即停**（避免图床挂时拖慢列表）；日志 `covers inline=10/13 fail=3 used=6KB`。
3. 接入 home/category/search（`if (tpl==='xqbj') list=await resolveCovers(list,r.host)`）+ detail（`pic && tplUsed==='xqbj'` 时 resolveCover）；detail 日志改 `pic=data(NKB)|url|no`。
4. key/iv 可用 env `FANS1_IMG_KEY`/`FANS1_IMG_IV` 覆盖。

**验证（真网拿不到图，必须 mock 本地图床）**：/tmp/f51test/cover_test.js 起本地 http 服务发 4 种响应（AES 密文图 / 明文 PNG / base64 文本密文 / 418 空），把 `/tmp/f51_com_home.html` 的 `z-image-loader-url` 批量替换成 `http://127.0.0.1:PORT/...` → home 断言 data:image/png 且 `base64decode === 原 PNG`、418 的保持 http URL 回退；结果 4/4 PASS（inline=10/13 fail=3）。回归：run_xq.js 22/22、run_fg4.js 12/12 仍全过（fg4 不内联）。`node --check` OK。
**坑**：`budget` 判断别写 `if (cost <= budget || budget === INLINE_BUDGET)` 这种「首个超预算也放行」；单图/总预算别写太小（麻豆社 #100：上限 200KB 会把大原图误判超限退回直链=回原状）；「图床挂/被风控」场景内联失败退回直链本身就是坏链，不能指望直链兜底。

## #143 91Pinse「详情页同步主页标题」：列表解析时缓存 id→vod_name，detail 优先取缓存、无缓存才回退页面 og:title

**需求**：91Pinse 详情页显示的标题要和主页（列表）卡片标题一致；站点详情页 `og:title`/`h1` 与列表 `vod_name` 对不上时以列表为准。

**实现（`影视/颜色/91Pinse.js` v1.0.0→1.0.1，commit 382ebb3，blob 3931e7f，911 行 35936B）**：
- 在 `cacheGet/cacheSet` 旁边加标题缓存：`TITLE_PREFIX = CACHE_PREFIX + 'title:'`（即 `pinse:v1:title:{id}`）、`TITLE_TTL = 7*24*3600`；
  `getListTitle(id)`（`cacheGet` + `cleanText`）、`setListTitle(id,title)`、`rememberTitles(list)`（逐条 `setListTitle`）。
- `home` / `category` / `search` 拿到 `parseCards` 的 list 后调用 `await rememberTitles(list)`（三处都加）。
- `detail`：先 `let listT = await getListTitle(id)`；若 `listT` 存在则 `title = listT`；无缓存时回退 `og:title / h1 / title`（`stripSiteSuffix(cleanText(...))`）并把页面标题回填缓存 `setListTitle(id, title)`；最后 `title || '91Pinse ' + id` 兜底。列表标题与页面标题不同时打日志 `[detail] 标题同步主页: page="…" -> list="…"`。
- 注意：缓存 key 走 `CACHE_PREFIX`，与 fetchPage 缓存无冲突；`getListTitle` 必须 try/catch（宿主的 `getCache` 可能抛）。

**验证法**：`/tmp/pinse_test2/title_sync.js`（本地 http mock，stub `omnibox_sdk` 的 getCache/setCache 用内存对象——不 stub 的话 require 失败走 fallback stub 缓存恒 null，测了等于没测）：`/v/` 列表卡 id=101 标题「主页标题A一_long」，`/v/101` 的 og:title 是「详情页标题A」→ home 后 detail(101) 断言返回列表标题；无缓存的 id=202 → 回退页面标题「页面标题C」；不存在 id=999 → `91Pinse 999`。**5/5 PASS**；原有 mock 回归 run.js **24/24 PASS**。
**坑**：测试桩不挂 omnibox_sdk 时 `cacheGet` 恒空、`cacheSet` no-op，新逻辑会「看似通过」，必须显式 stub 缓存并在同一进程里先 home 后 detail。

## #144 91Pinse「主页有封面，详情页不显示封面」：详情页要从列表卡片封面兜底（id→vod_pic 缓存）

**现象**：v1.0.1 修完标题同步后用户反馈：标题对了、主页有封面，但**详情页没封面**。
**根因**：`detail` 只取 `metaContent(html, 'og:image')`；站点部分详情页没有 og:image（参考实现 `Just-Spider/SpiderFor91 91Pinse.py` 的 `page_metadata()` 也返回空 thumbnail_url，然后 `thumbnail = data.get("thumbnail_url") or row.get("thumbnail_url")` ——同样回退列表封面）。og 缺失时 vod_pic='' → 宿主详情页无图。
**修法（`影视/颜色/91Pinse.js` v1.0.1→1.0.2，commit 9abe540，blob 5bcdc98，943 行 37391B）**：
- 与标题缓存同款：`PIC_PREFIX = CACHE_PREFIX + 'pic:'`（`pinse:v1:pic:{id}`，TTL 7 天），`getListPic(id)` / `setListPic(id,pic)` / `rememberPics(list)`；home / category / search 三处 `await rememberTitles(list); await rememberPics(list);`。
- `detail`：先 `let pic = absUrl(metaContent(html,'og:image'), HOST)`；空则 `pic = await getListPic(id)` 兜底；有值则回填 `setListPic`。`picFrom` 记来源，日志 `pic=og|list|n`（原来只有 y/n，看不出是站点自带还是兜底）。
- 不要只加强 `og:image` 正则或拿详情页第一张 `<img>` 凑：详情页还有站徽/广告图，容易把无关图当封面。
**验证**：`/tmp/pinse_test2/title_sync.js` 扩展：列表卡 101/102 都有 `data-original` 封面；`/v/101` 有 og:image 且标题不同 → 用列表标题（`pic=og`）；`/v/102` **没有 og:image** → `vod_pic === BASE/uploads/102.jpg`（列表兜底）；无缓存 202 回退页面标题；999 兜底 `91Pinse 999`。**7/7 PASS**；`run.js` 原套 **24/24 PASS**；`node --check` OK。
**连带教训**：宿主在列表点进详情时，列表解析一定先跑过（记住 `rememberPics` 的 TTL 别短于会话），详情缺失的元数据优先从列表缓存补，比二次抓列表页稳且不增加请求。

## #145 黑料不打烊「不显示封面」：hl365.com 的 pic.biacea.cn 封面是 AES-128-CBC 密文图（同 haijiao3 key），脚本解密转 data URI 内联

**现象**：用户报「黑料不打烊.js 不显示封面」；脚本 v1.0.3 解析出的 `vod_pic` 都是 `https://pic.biacea.cn/upload_01/xiao/...jpeg` 正常 URL。

**诊断（关键）**：
- `curl` 拿到的响应头是 `200 image/jpeg`、223472B，看起来正常；但**字节以 `3e aa 70 8e…` 开头、熵 7.999、不是 JPEG/PNG 魔数** → 是密文。
- 站点首页内联 JS 有 `decryptImage(base64str)`，`$.ajax(bgUrl,{xhrFields:{responseType:'arraybuffer'}})` 后 `bgEle.style.backgroundImage='url("data:image/'+ext+';base64,'+decryptStr+'")'` —— 站点自己在前端解密。
- 用 haijiao3 同款 **key ASCII `f5d965df75336270`、iv ASCII `97b60394abc2fbe1`、AES-128-CBC（setAutoPadding(false) + 手剥 PKCS7）** 解密 → `ff d8 ff e0 … JFIF` 真 JPEG。**注意 key/iv 是 16 个 ASCII 字符，不是 32 hex**（openssl 要 `-K` 用 `od -An -tx1` 转 hex 否则 "hex string too short"）。
- 镜像 hlbdy.com 的 `loadBannerDirect('/files/image/5/5933/5933.jpg')` 是**明文 JPEG（ff d8 ff）**，不用也**不应**内联（省包体）；hlbdy 详情 og:image 也是明文 URL。
- 因此现象由「封面密文」造成：宿主直接加载 URL 显示不出图；与 51fans1 #142 属同一类（haijiao3 主题）。

**修法（`影视/颜色/黑料不打烊.js` v1.0.3→1.0.4，commit `1e8d6d4`, blob `43d0eb97`, 724 行 31948B）**：
- 顶部 require `http/https/zlib/crypto`（try/catch）。
- 常量：`IMG_AES_KEY`(env HLBDY_IMG_KEY 默认 f5d965df75336270)、`IMG_AES_IV`(HLBDY_IMG_IV 默认 97b60394abc2fbe1)、`INLINE_IMG_MAX` 默认 **3MB**（首页有 1.5MB 的加密 PNG，700KB 上限会漏掉 1 张）、`INLINE_BUDGET` 默认 14MB、`INLINE_CONC` 6、`INLINE_TIMEOUT` 8000、`INLINE_DEADLINE` 12000。
- `sniffImage(buf)`（JPEG ff d8 / PNG 89504e47 / GIF / WEBP）、`fetchImageBinary(url,referer,depth)`（原生 http/https，≤4 跳 3xx，gzip/deflate/br，UA+Referer）、`decodeCover(buf)`（明文嗅探 / base64 文本 / AES-128-CBC 剥 pad 再嗅探）、`coverCache` Map（≥80 清 oldest；失败不缓存方便重试）、`resolveCover(url,host)`（明文→保持 URL 且缓存；密文→解密成 data URI；失败→原 URL）、`resolveCovers(list,host)`（并发 worker、预算、deadline、连续失败 4 张停；日志 `covers inline=N/M failed=K used=KB`）。
- 接入：home/category/search 在 `parseList` 后 `await resolveCovers(list, r.host)`；detail 在 `pic = absUrl(...)` 后 `await resolveCover(pic, r.host)`。
- 实测坑：30 张封面总明文 6.65MB（平均 221KB，其中 1 张 1.5MB PNG / 30 张里有 1 张 1.5MB 加密 PNG），所以 IMG_MAX 至少 2MB、BUDGET 需 ≥ 10MB，否则最后一张被漏掉（首轮 29/30 就是这张 1.5MB 的）。

**验证**：
- 本地 mock 图床（/tmp/hlbdy_test/run_local.js；复用真封面密文 + hlbdy 明文）：加密返回 data:image/jpeg 且 base64 解出 `ff d8 ff`；明文保持 URL；detail 封面内联 → **8/8 PASS**。
- 真网端到端（mock SDK 供 hl365 首页/详情 HTML，图真走 pic.biacea.cn）：home **30/30 内联**（`list 30 inline 30`，253ms），category/search 各 30/30，detail 封面 data URI（99123 字符）；hlbdy.com 首页 22 张明文保持 URL 0 内联。`node --check` OK。

## #146 xiguaai.net（西瓜短剧）适配：SSR 首页 + JSON API 全链路 + POST 分集 playback 取 m3u8

**站点**：https://xiguaai.net/ 「西瓜短剧」（AI 成人短剧），沙箱直连 200，无 CF 挑战。`@name 西瓜短剧`，脚本 `/workspace/OmniBox-Spider/影视/颜色/西瓜短剧.js` v1.0.0（45368B，commit `3a49ce60a3a24f764646d3ebd54f2c4a7515d4fa`，blob `fa410435e55a672ce3ac61141b037c8f69d06f4d`）。

**站点事实（2026-12-18 实测，fixtures 在 /tmp/xga/）**：
- 首页 `/` SSR 30 张 `div.hg-drama-card`（3 个 `.hg-card-grid`+排行榜），轮播在 `<script type="application/json" data-hero-slides>[...]</script>`（字段 title/episode/cover/year/desc/isAd，8 条）。卡片封面真实地址在 `img[data-src]`（`src` 是 cover-placeholder.png），卡片标题 `h3.hg-drama-card__title`，集数 `span.hg-drama-card__episode`（"更新至9集"/"全3集"），分类 `data-track-type-name`。**每张卡只有一处 img**，块解析用「下一个 class 含 hg-drama-card 的位置」当边界 + 3000-4000 字防止串位；按 id 去重。
- 分类/页面路由：`/ai-duanju/`(AI成人短剧 37 页/737 条)、`/ai-manju/`(AI成人漫剧 5 页/84)、`/ai-mogai/`(AI魔改 3 页/55)、`/ai-xiguayuanchuang/`(西瓜原创 7 页/125)、`/newest`(51 页)、`/recommend`(51 页)、`/ranks/{hot,recommend,potential}/`（各 20 条 `.hg-rank-item`，无分页；`/ranks/hot/2/` 404）、`/tag/{slug}/page/{n}/`（`/tag/都市/` 7 页）、`/search/{kw}/` 与 `/search/{kw}/{n}/`、`/detail/{id}/`、`/video/{id}/`、`/video/{id}/ep-{n}/`。分页数从 `data-pages="N"`（`.hg-pager__jump` 标签上）拿，兜住 `max="N"` 与 pager 内最大页码。
- **JSON API**（全部匿名可用）：
  - `GET /api/videos/category/{slug}?sort=latest|hot|score|collect&page=N&size=20` → `{status:1,data:{items:[...],pagination:{page,pages,size,total}}}`；`sort=latest` 有效（=默认）；`sort=new/hot` 等同忽略，未知 slug → `status:0,msg:"分类不存在"`。
  - `GET /api/videos?sort=new&page=N&size=20` → 全站 51 页/1002 条，**与 `/newest` 页面完全一致**（`sort=new`/`latest` 同序）。
  - `GET /api/search?q={kw}&page=N&size=20` → `data:{engine:"vector",items,pagination}`；必须用 `q`（keyword/wd → status 0「请输入搜索关键词」）；`/api/search?keyword=` 也无用。
  - `GET /api/videos/{id}` → `data` 含 title/cover/description/tags/breadcrumb/episodes:[{ep_num,title,duration,status}]/episode_count/total_episodes/is_finished/created_at…
  - **`POST /api/videos/{id}/episodes/{ep}/playback` Body `{}`**（头 Content-Type/Accept json + Origin + Referer）→ `data.streams.main/hevc/preview`（m3u8）+ `cdn{m3u8Enabled,otherEnabled,authKey,authValue,app}` + `timestamp`。**旧的 `POST /api/videos/{id}/playback` 永远 status 0「播放参数无效」**；`GET /api/videos/{id}/play?ep=1` 返回「请使用 POST 分集播放取址接口」。m3u8 实测 200/9413B，AES-128（key 也在同域）；封面 `pic.hfdqcn.cn` 不校验 Referer/auth_key（过期 auth_key 仍 200）。
- 榜单页不是 `.hg-drama-card`，而是 `.hg-rank-item`（`data-track-id`、`h2.hg-rank-item__title`、`img[data-src]`、`.hg-rank-num`、`\d+ 热度`）；`/ranks/` 没有 `data-pages`。
- 详情页 `og:image` 指向 `expose.eisees.com` 返回 200 空 body（坏链）；封面取正文 `img[data-src]` 或 `hg-web-detail__poster img` 即可，**不能用 og:image**。HTML 选集 `[data-ep-grid] a[data-ep-id]`。
- 搜索页搜索词走路径 `/search/{encodeURIComponent(kw)}/`（fixture 文件名 URL 编码）；`/api/search` 优先，HTML 兜底。

**脚本设计**：
- stdout 守卫 `__xgGuard` 置于所有 require 之前（同 #86/#140）；`const EXPORTS = {...}; module.exports = EXPORTS; if (runner&&runner.run) try runner.run(module.exports) catch; else if (require.main===module) { ...stderr 输出 CLI... }`（#141 顺序）。
- 环境变量 XIGUAAI_HOST/UA/TIMEOUT(20000)/CACHE_TTL(300)/COOKIE/DEBUG；缓存前缀 `xigua:v1:`，TTL 分级 HOME=300/ CATEGORY·SEARCH=240/ DETAIL=120。
- 分类 CLASSES：home + 4 个 AI 分类 + newest + recommend + ranks-hot/recommend/potential；FILTERS 只给 4 个 AI 分类挂 `sort`（latest/hot/score/collect，键 `key:'sort', init:'latest'`）；`pickSort` 兼容 filters/extend/ext/filter 且支持数组值。
- `category()` 分派：AI 分类 → category API → 失败 HTML 兜底；`newest` → `/api/videos?sort=new`；`recommend` → HTML `/recommend/{n}/`；`ranks-*` → `/ranks/{key}/` rank 解析；`tag:` 前缀 → `/tag/{slug}/page/{n}/`；其它 → HTML 分类页。`normCat` 兼容 `category/cateX`、`ranks/hot`（→ `ranks-hot`）、`tag/都市`（→ `tag:都市`）。
- 详情：`/api/videos/{id}` 优先，失败走 HTML `/detail/{id}/`；episodes 排序去重生成 `playId = 'xg_' + id + '_' + n`（名字 第N集）；`vod_remarks`：is_finished→全{total}集，否则 更新至{episode_count}集；同时填 vod_play_sources + 兼容 vod_play_from=西瓜短剧 / vod_play_url（`第N集$xg_id_n#...`）；type_name 取 breadcrumb[0].name；vod_year 取 created_at 年份。
- 播放：`decodePlayId` 支持 `xg_{id}_{ep}` / `{id}_{ep}` / 纯数字+ep 参数 / 通用数字对；`fetchPlayback` POST `{}`；urls 依次 主线(main)、H265(hevc)、预览(preview，去重)；header = UA + `Referer: HOST/video/{id}/`；parse=0；失败重试一次后返回空 urls + 日志。
- 搜索：`/api/search?q=` 优先，HTML `/search/{kw}/` 兜底，pagecount 用 data-pages。

**验证**：
- `node --check` OK。
- 真网自测 `/tmp/xgtest/run.js`（直接 require 脚本，OmniBox fallback）：**26/26 PASS** —— home 30 卡+8 banner（全是 https 封面）、ai-duanju latest p1（pc=37 total=737 首条 9986）、sort=hot 首条 3709、score p2、newest p2（pc=51 首条 9820）、recommend p2（pc=51、20 卡全封面）、ranks-hot 20 条、tag 都市（7 页）、search 妈妈（pc=4 total=66，p4=6 条）、detail 9457（20 集/网格全/remarks=更新至20集、tags 全）、detail via playId、detail 3709 全15集、play xg_9457_1 urls=2 首条 m3u8 200 9413B `#EXTM3U`、play ep20、纯数字 id+ep。
- 守卫/导出顺序测试 `/tmp/xgtest/guard_order.js`（stub omnibox_sdk 把 log 写 stdout + stub spider_runner）：stdout 只剩合法响应 JSON，日志信封/纯文本都进 stderr；`RUNNER_SEEN=["home","category","detail","search","play"]`。
- 推送：Contents API PUT（新建，远端 404）→ commit `3a49ce60a3a24f764646d3ebd54f2c4a7515d4fa`；API 回读 19 项关键字段全在。`git fetch origin main --depth=1` **再次卡死（GnuTLS，历史问题，#135）**，kill 后用 API 回读确认，本地该文件留 untracked。
- 提醒用户：宿主按 @version 缓存旧实例，需「删除源→重新导入」。

## #147 xiguaai.net 封面缺失根因：pic.hfdqcn.cn 是 AES-128-CBC 密文图（同 haijiao3 主题）+ .webp 变体 + play 探活

**现象**（用户 m30345）：西瓜短剧 v1.0.0「获取不到主页封面且视频加载失败，一直在转」。封面部分是脚本已知缺陷：脚本返回的 `vod_pic` 是 `pic.hfdqcn.cn/upload_01/upload/....jpeg?auth_key=...` 原始 URL，宿主直接当图片加载只拿到**密文**。

**根因（封面）**：
- 站点自己的 `window.__cloudfrontCompat = {enabled:true,postBridge:true,imageRefreshEnabled:true,endpoint:"/api/edge/request",imageOrigin:"https://pic.hfdqcn.cn",sessionMaxAgeSeconds:86400}`、`window.imageCDNConfig={"webp":{"enabled":true,"base":"https://new2.hfdqcn.cn","hosts":["pic.hfdqcn.cn","new.hfdqcn.cn","image.hfdqcn.cn","pic.aluxvl.cn","xiguaai.net"]}}`。
- `/static/web/js/plugins/` 下 `crypto-image-protocol.js`：`CryptoImageProtocol={decryptEnabled:true,decryptKey:"f5d965df75336270",decryptIV:"97b60394abc2fbe1"}`（**和 haijiao3 主题同一套 key/iv**）；`crypto-image.js` / `crypto-image-worker.js` 取字节后 AES-128-CBC 解密再转 data URI。
- 解密样例：`enc 164544 → dec 164542 头 ffd8ffdb`（JPEG）；PNG 同理 `89504e47`。`Content-Type: binary/octet-stream`；`pic.hfdqcn.cn` 不校验 Referer/auth_key（过期 auth_key 仍 200）。
- 封面尺寸分布（home 31 张卡片封面去重）：min 92KB / median 189KB / max 5.1MB / **11 张 >1MB** / 合计 42.7MB；2.37MB、4.53MB 的大图是 hero slides 的 PNG 封面（`data-hero-slides` JSON 里的 cover，同时挂在 `<img>` 上 width=118 height=210）。**全量内联原图不可行**。
- **`new2.hfdqcn.cn` 的 `.webp` 变体**（站点 `crypto-image-rules.js` 的 `normalizeWebp(w)` + `webpUrl(src,webp)`）：
  `webpUrl = webp.base + url.pathname + '.webp'` —— **保留原扩展名、不带 query**；仅当 host ∈ 上面 5 个 hosts、pathname 以 `.jpe?g|.png|.bmp` 结尾、不以 `/static/` 开头、非同源 `/upload/` 时可用。实测 `https://new2.hfdqcn.cn/upload_01/upload/20261214/2026121411514596191.png.webp` → 200/266512B **加密**，解出 266502B **WebP RIFF**（原 PNG 2.37MB）。12 张封面 webp 变体全部 200 且解出 WEBP，平均 353KB（168–551KB）。**并非越小越好**：有 jpeg 原图 164KB vs 其 webp 317KB → 原图更小；所以「先解原图，解密后 >600KB 才去试 webp 取较小者」。
- 缩放参数无效：`&imageMogr2/thumbnail/300x` 被忽略（同尺寸 164544B）；`new2` 用原后缀也 164544→new2 原图 594352B（更大）。

**修法（v1.0.1，`/workspace/OmniBox-Spider/影视/颜色/西瓜短剧.js`，commit `4ad29720a4`，blob `67a43116ce`，56765B）**：
- 常量：`COVER_INLINE`(env `XIGUAAI_COVER_INLINE`!=='0')、`INLINE_IMG_MAX` 2MB、`INLINE_BUDGET` 12MB、`INLINE_CONC` 4、`INLINE_TIMEOUT` 8000、`INLINE_DEADLINE` 12000、`COVER_AES_KEY/IV`（env `XIGUAAI_IMG_KEY/IV` 可覆盖）、`WEBP_SWITCH_SIZE` 600KB、`WEBP_BASE='https://new2.hfdqcn.cn'`、`WEBP_HOSTS=[...]`。
- 函数：`sniffImage`（jpg/png/gif/webp 魔数）、`isEncCover(url)`（host 以 `.hfdqcn.cn`/`.aluxvl.cn` 结尾，或 pathname 含 `/upload_01/`、`/upload/upload/`）、`webpVariant(url)`（按站点规则生成）、`fetchBinary(url,referer,timeout,depth)`（原生 http/https Buffer + gzip/deflate/br + ≤4 跳 3xx + Referer）、`decodeCover(buf)`（先明文嗅探→AES-128-CBC setAutoPadding(false) 手动剥 pad→嗅探）、`coverCache` Map（≤80 条；明文图也 set(raw,raw) 缓存）、`resolveCover(url,host)`（明文→保持 URL；密文→原图解出；若 >600KB 试 webp 变体取小；> IMG_MAX 或失败→回退原 URL）、`resolveCovers(list,host,key='vod_pic')`（只处理 isEncCover 的项；并发 worker、budget、deadline、连续失败 4 张且零成功即停；日志 `covers inline=N/M fail=K used=KB key=`）。
- 接入：home（list + banner `backgroundImage` 也 `resolveCovers(banner, HOST, 'backgroundImage')`）、category（AI API / newest / rank / HTML 路径）、search（API / HTML）、detail（`pic = await resolveCover(pic, HOST)`；日志 `pic=data(NKB)|url|n`）。
- **play 探活**（排查「一直转」）：`clean` 出来后对前 ≤3 条候选 `httpRequest(url,{headers:{UA, Referer: HOST/video/{id}/}, timeout:8000})` → 记录 `probe{i}=200/9413B/m3u8`；若第 0 条不是 200+#EXTM3U 而后面有可用的则把它移到最前。`play` 日志含 `probe0=... probe1=...`，宿主贴日志即可判断宿主网络能否到 `yd-vobv-hls.bustvg.cn`。

**验证**：
- `node --check` OK。
- 真网 `/tmp/xgtest/cover_test.js`：home `covers inline=30/30 fail=0 used=6501KB key=vod_pic` + `inline=8/8 used=1948KB key=backgroundImage`，30 张 data:image/jpeg（b64 头 `/9j/`），**JSON 11.01MB**；首轮 17.5s（冷连接），稳态 2–3s（conc 6: 1.9s, conc 8: 1.76s, conc 4: 2.4–2.7s）。detail 9457 `pic=data(161KB)`；play `probe0=200/9413B/m3u8 probe1=200/8840B/m3u8`。
- `/tmp/xgtest/guard_big.js`：9MB JSON 过 stdout 守卫 → 仍被宿主可解析（`JSON.parse` 成功、list 30）；日志仍走 stderr。
- 回归 `/tmp/xgtest/run.js`：`XIGUAAI_COVER_INLINE=0` 时 26/26 PASS（7.4s）；默认开启时也 26/26 PASS（4m39s，因为 12 次调用都内联 20–30 张，测试本身耗时，非单次调用）。断言 `vod_pic` 要改成容忍 `data:image/`。
- 推送 Contents API PUT（远端 sha `fa410435e5` 45368B → 56765B）：commit `4ad29720a4bcb55da2529f050c631dec2dc78cd9`，blob `67a43116ceeeb3a5b8597fd642395fd0122241b4`；API 回读 `@version 1.0.1`/`decodeCover`/`resolveCovers`/`webpVariant`/`probe${i}=`/`probes.findIndex`/`WEBP_SWITCH_SIZE`/`isEncCover` 全 True；`git fetch origin main --depth=1 && git reset --hard FETCH_HEAD` 对齐 HEAD=4ad2972。
- 提醒：宿主按 @version 缓存，需删源重新导入；若宿主日志 `covers inline=0/N fail=K` 说明宿主网络到 pic.hfdqcn.cn 也不通；若 `play` 日志 `probe0=ERR/403` 则说明宿主到 m3u8 不可达或已过期（auth_key 约 3 分钟过期，过期 403；ts/key 在 tp*.hfdqcn.cn，带 auth_key）。

## #148 xiguaai.net「封面正常了，视频加载不出来/一直在转」：EdgeOne WAF 拦「带端口的 Origin/Referer」回 567，脚本内起本地 HLS 代理绕开

**现象**（用户 m30757）：西瓜短剧 v1.0.1 日志 `covers inline=30/30 fail=0` + `banner 8/8` + `detail pic=data(183KB)` + `play ... probe0=200/4067B/m3u8 first=https://yd-vobv-hls.bustvg.cn/...`，宿主侧封面正常，但点播「视频加载不出来，一直在转」。

**根因**：站点 CDN（`yd-vobv-hls.bustvg.cn` / `tp*.hfdqcn.cn`，EdgeOne 防护）对 **Referer/Origin 的 host 带 `:port`** 的请求一律回 **HTTP 567**（7351B 中文 HTML「请求已被站点的安全策略拦截…Tencent Cloud EdgeOne 提供防护」）。宿主播放器页在 `http://<host>:<port>` 里（hls.js/XHR 自动带 `Origin: http://<host>:<port>`）→ 被 567 拦 → 一直转；脚本自测（Node 请求无 Origin）200，所以 `probe0=200` 看着一切正常。
- 实测矩阵（m3u8）：`Referer http://localhost:8080/`→567、`http://localhost/`→200、`http://127.0.0.1/`→200、`http://127.0.0.1:8080/x.mp4`→567、`http://192.168.1.5:8080/`→567、`http://192.168.1.5/`→200、`https://xiguaai.net:8443/`→567、`file://`/`null`/`android-app://`/无→200；`Origin http://localhost:8080`→567、`http://127.0.0.1`→200、`null`→567、`https://xiguaai.net`→200、`https://xiguaai.net:443`→567。同理写进请求头的 **任何 `host:port`** 都被拦。
- 顺带确认：m3u8 本身 `access-control-allow-origin: *`、带 `Allow-Methods: GET,HEAD,OPTIONS`、`Allow-Headers: x-cdn-auth,x-cdn-app`、`Content-Type: text/plain`；m3u8 必须带 `auth_key` **且** `v=3`、`time=0`（少一个 403）；ts/key AES-128 分片是**加密码流**（原始字节无 0x47 同步，校验同步要解密）；auth_key 约 3 分钟过期（过期 403）。

**修法（v1.0.2，`/workspace/OmniBox-Spider/影视/颜色/西瓜短剧.js`，commit `63792408335df614d96a07cdf74a89c379a1834e`，blob `a239c0095d99715530a47461bd0a120ca671c681`，70682B / 1687 行）**：脚本进程内起本地 http 代理（参考 `短剧/红果.js` 的 `/media.mp4` 流服务）：
- 常量：`PROXY_ON`（env `XIGUAAI_PROXY=0` 关）、`PROXY_PORT`（默认 10009，占用自动换随机端口）、`PROXY_HOST='0.0.0.0'`、`PROXY_BASE_ENV`（env `XIGUAAI_PROXY_BASE` 覆盖）、`PROXY_MAX_FLOWS=32`。
- `detectLanIp()`（os.networkInterfaces 取首个非内网 IPv4，退回 127.0.0.1）；`proxyBaseFor(context)`：优先 `XIGUAAI_PROXY_BASE` → `context.headers.host / context.baseURL` 的 **hostname** + 代理端口（不能沿用宿主 web 端口）→ `detectLanIp()`。
- `rawGet(url,{headers,method,timeout})`：干净出站（**不带 Origin/Referer**，`Accept-Encoding: identity`，Buffer 原样、支持 Range/HEAD，gzip/deflate/br 兜底解压）。
- `buildFlow(id,ep,variant)`：`fetchPlayback(id,ep)` → 取 `streams.main/hevc/preview` → `rawGet(m3u8)` → 逐行重写：`#EXT-X-KEY` URI→`/xg/{id}/{ep}/{v}/key/N`、`#EXT-X-MAP` URI→`/xg/{id}/{ep}/{v}/init/N`、`#EXT-X-MEDIA` URI→`.../res/N`、分片行（相对 URI 用 `absUrl(line, src)` 解析后取绝对）→`/xg/{id}/{ep}/{v}/seg/N.ts`；流状态放 `_flows` Map（key `id|ep|variant`，LRU 32）。
- `handleProxy(req,res)`：路由 `/xg/health`→`xg-ok`；`/xg/{id}/{ep}/{m|h|p}/index.m3u8`→buildFlow 后回重写文本（`application/vnd.apple.mpegurl`, `no-store`）；`key/N`、`init/N`、`res/N`、`seg/N.ts`→用干净头取上游，**透传 Range（206 + Content-Range）与 HEAD**；上游 403/404/410/5xx → `buildFlow` 重建（新 auth_key / 新 token）再试一次；CORS：有 `Origin` 请求头时回显该 Origin + `Access-Control-Allow-Credentials: true`，否则 `*`；`OPTIONS`→204；seg 的 Content-Type 固定 `video/mp2t`。
- `listenProxy(port)` / `startProxyServer()`：`http.createServer` 监听 `PROXY_HOST`（`srv.unref()` 不阻塞 CLI），失败则换端口 0；日志 `proxy 监听 0.0.0.0:10009`、`proxy m3u8 id= ep= v= segs= keys= init=`。
- `play(params, context)`：有 `PROXY_ON` 且代理起来时，urls 改成 `{name:'主线', url:'http://<host>:<port>/xg/{id}/{ep}/m/index.m3u8'}`, `H265`→`h`, `预览`→`p`；`header` 只留 `{ 'User-Agent': UA }`（不带 Referer）；日志 `play v=1.0.2 proxy=http://… health=ok m3u8=200/1917B/hls id= ep= urls=`；代理失败或 `XIGUAAI_PROXY=0` 回退原来的直链逻辑。

**验证**：
- `node --check` OK。
- 真网 `/tmp/xgtest/e2e_real.js`：拿代理 m3u8 URL 带 **故意坏的 `Origin: http://127.0.0.1:3080` + `Referer: http://127.0.0.1:3080/`** 请求代理：m3u8 200/1917B（重写为 `/xg/9457/1/m/key/0`、`/seg/0.ts`）、key 200/16B、seg0 **200/4170608B**（直连同头会被 567/403）。
- mock `/tmp/xgtest/proxy_test.js` 17/17 PASS：代理 URL 形态、m3u8 重写、key/seg、`Range: bytes=0-99`→206+Content-Range 且上游确实收到 Range、seg 上游 403 触发重建重试（`pbCalls` 增加）→200、H265 的 `EXT-X-MAP`→`init/0` 转发、OPTIONS 204、CORS 回显、`/xg/health`、越界 seg 404、**上游 `/hls/*` 全部请求都没有 origin/referer**。
- 真网回归 `/tmp/xgtest/run.js`（v1.0.2，默认代理开启）：26/26 PASS（`play urls n=2 first=http://172.23.0.2:10009/xg/9457/1/m/index.m3u8`、末尾 fetch m3u8 200）；`XIGUAAI_PROXY=0` 时 `direct_test.js` 回退 https 直链 + `probe0=200`。
- 推送 Contents API PUT（远端 sha `67a43116ceeeb3a5b8597fd642395fd0122241b4` 56765B → 70682B）：commit `63792408335df614d96a07cdf74a89c379a1834e`，blob `a239c0095d99715530a47461bd0a120ca671c681`；API 回读 `@version 1.0.2`/`SCRIPT_VERSION = '1.0.2'`/`startProxyServer`/`handleProxy`/`buildFlow`/`rawGet`/`proxyBaseFor`/`PROXY_ON`/`Access-Control-Allow-Origin`/`proxy 监听`/`XIGUAAI_PROXY` 全在，本地与远端一致；`git fetch origin main --depth=1 && git reset --hard FETCH_HEAD` 对齐 HEAD=`6379240`。
- 提醒：宿主按 @version 缓存，需删源重新导入；新日志应看到 `proxy 监听 0.0.0.0:10009`、`play v=1.0.2 proxy=http://<host>:10009 health=ok m3u8=200/… hls`、播放时 `proxy m3u8 id=… segs=…`；若 `health=ERR` 说明宿主访问不到自己主机的 10009 端口（防火墙/容器网络），可设 `XIGUAAI_PROXY_BASE`/`XIGUAAI_PROXY_PORT`；若 `m3u8=502` 说明脚本网络到源站失败。
- v1.0.3 补丁（commit `e1ce903c8a3156b824eb11d27664af7dc740baf8`，blob `9cab5203cf2569d5db388326029f07d1f66e5735`，70960B）：`XIGUAAI_PROXY_PORT=0` 现在真的走系统随机空闲端口（旧写法 `Number(env) || 10009` 会把 0 吞成 10009 → 改成解析后 `n>=0 && n<=65535` 才采用），`XIGUAAI_PROXY_HOST=127.0.0.1` 只监听本机回环；实测 `proxy 监听 127.0.0.1:44603` + `play … proxy=http://127.0.0.1:44603 health=ok m3u8=200/1917B/hls`（真网）。不想起任何本地端口时的替代：宿主页面走 80/443（Origin 不带端口 → `XIGUAAI_PROXY=0` 直链）、远程中继（CF Worker/VPS 跑同一重写逻辑）、宿主外置原生播放器（无浏览器 Origin）。
- 西瓜短剧 v1.0.4（commit `ebf758d8c0e71f1b955c2cd0f612bc387bd10217`，blob `5e32b02c51c759605c774f3952a936d7511f94db`，71914B）：方案一（宿主 Web 入口放 80/443，浏览器 Origin/Referer 无端口 → 不被 EdgeOne 567 拦，实测无端口 Origin `http://omnibox.local` 下 m3u8 200/9413、key 200/16、seg0 200/4170608）。脚本 `XIGUAAI_PROXY` 改为三态：'' 自动 / '0' 关 / '1' 开；`wantProxy(context)` 读 `context.headers.host||context.baseURL`，端口为 80/443 或空 → 直链，其它端口 → 本地代理，拿不到 host→保守走代理；`play(params, context)` 用 `if (wantProxy(context))`。测试矩阵：noport/baseurl_noport/host:80/host:443→直链；host:3081/baseURL:3080/无 context→代理；env=0→直链、env=1→代理。

## #149 爱豆 (aida5)「视频加载不出来」：站点按 UA 分流（移动 UA 全站 404 / 抓取类 UA 挂起），脚本内起本地 m3u8 中转（只中转清单，分片不中转）

**现象**（用户 m31286）：`爱豆.js` v1.6.5 首页/分类/详情/封面都正常（脚本侧用 Node 桌面 UA 请求站点 200），用户点播放「视频加载不出来」。

**根因**：`w18.aida5.buzz` 按 `User-Agent` 分流（2026-12 实测）：
- 移动 UA（Android Chrome/Firefox、iPhone Safari、iPad、Dalvik、三星浏览器…）→ **全站 404**（首页、`/api/m3u8/` 都一样），宿主网页播放器在手机/WebView 里带着浏览器自己的 UA 去拉 m3u8 → 404 → 加载不出来；脚本拿不到、也改不了播放器的 UA；
- `curl`/`Wget`/`okhttp`/`Java`/`Apache-HttpClient` 类 UA → 挂起不返回（6s 超时）；
- 桌面浏览器 UA、ExoPlayer、AppleCoreMedia、VLC、Lavf、`Go-http-client/1.1`、空 UA → 200。
- 分片地址（`v1.passtorch.art/*.pdf` 实为 TS 流：首字节 0x47、Content-Type `application/pdf`）**不做 UA 校验**（移动 UA/curl/okhttp 全 200）；清单本身无 AES（`#EXTINF`+`#EXT-X-PLAYLIST-TYPE:VOD`+ENDLIST，2443 段）。所以只需中转清单，分片保持绝对 URL 直连。
- 另：detail 里 `vod_play_from` 是 `dplayer`，play 返回 flag `'play'`（不一致但不影响播放，非本故障因）。token 参数不校验（带/不带宽 token 都 200）。

**修法（v1.6.6，`/workspace/OmniBox-Spider/影视/颜色/爱豆.js`，commit `26b2f8c74fb35ef583946de91ad2fa7e0f90bf3e`，blob `c44b9bd30ee83db4b999f81cb960fc8364abbd6b`，33927B / 842 行）**：脚本内起本地 HTTP 中转（只中转 m3u8，参考西瓜短剧 v1.0.2）：
- 常量：`DESKTOP_UA`、`RELAY_SETTING`（env `AIDOU_RELAY`/`AIDOU_M3U8_RELAY`：'' 自动 / '0' 关 / '1' 强开）、`RELAY_PORT`（env `AIDOU_RELAY_PORT`，默认 10010，可设 0 随机）、`RELAY_LISTEN_HOST`（默认 0.0.0.0）、`RELAY_PUBLIC_BASE`（env `AIDOU_RELAY_BASE`）；`SCRIPT_VERSION='1.6.6'`。
- `clientUaOf(context)`：`context.headers['user-agent']`（多种大小写）→ `context.userAgent` / `context.ua`。
- `relayDecision(context)`：env 优先；无 UA → `ua-unknown` 走中转；`/Mobile|Android|iPhone|iPad|iPod|HarmonyOS|Dalvik|Windows Phone|Opera Mini/` → `ua-mobile`；`/curl|Wget|okhttp|Apache-HttpClient|^Java\/|python-requests|python-urllib|libwww|HTTPie|axios/` → `ua-tarpit`；`Mozilla/5.0|AppleWebKit|Gecko/` → `ua-desktop` 直链；其余 `ua-other` 直链。
- `relayBaseFor(context)`：`RELAY_PUBLIC_BASE` → `context.headers.host`（或 `x-forwarded-host`）的 hostname + 中转端口 → `context.baseURL` → `detectLanIp()`（os.networkInterfaces 首个非内网 IPv4，退回 127.0.0.1）。
- `relayUrlFor(m3u8Url, context)`：`http://<hostname>:<port>/aidou/m3u8?u=<base64url(m3u8)>`。
- `fetchPlaylistText(url)`：原生 https/http，`User-Agent: DESKTOP_UA`、`Accept: */*`、`Accept-Encoding: identity`、`Referer: <origin>/`，≤4 跳 3xx，gzip/deflate/br 兜底。
- `absolutizePlaylist(text, baseUrl)`：`#EXT-X-KEY/MAP` 的相对 `URI="..."` 与相对分片行绝对化（本站点为绝对 URL，兜底）。
- `handleRelayRequest(req,res)`：路由 `/aidou/health`→`aidou-ok`、`/aidou/m3u8?u=`→base64url 解码；白名单 host（`AIDOU_PLAY_HOST`/SITE_API/activeMirrors 的 hostname）+ path 必须 `/api/m3u8/`，否则 403；上游 200 → `Content-Type: application/vnd.apple.mpegurl`、`Cache-Control: no-store`、`Access-Control-Allow-Origin: *`、`Access-Control-Allow-Headers: range, content-type, accept, origin`；OPTIONS 204；HEAD 只写头；上游非 200 → 502；日志 `[relay] m3u8 ok status=... bytes=... segs=... ct=...`。
- `ensureRelayServer()`：`http.createServer` 监听 `RELAY_LISTEN_HOST:RELAY_PORT`（0 → 系统随机端口并更新 `relayPort`）；失败 resolve(null)，日志 `[relay] listen ... failed`；成功日志 `[relay] listening 0.0.0.0:10010 path=/aidou/m3u8`。
- `play(params, context)`：归一化老 playId 后，`decision.relay && /^https?:\/\//` → `ensureRelayServer()` 成功则 `outUrl = relayUrlFor(...)`、`mode='relay'`，失败回退直链；日志 `[play] v=1.6.6 mode=relay reason=ua-mobile ua=<前70字符> url=<前160字符>`；返回 `{parse:0,jx:0,flag:'play',url:outUrl,urls:[{name:'播放',url:outUrl}],header:{User-Agent:DESKTOP_UA,Referer:SITE_API/,Origin:SITE_API}}`。
- 头注释加 `@version 1.6.6` + env 说明（AIDOU_RELAY / AIDOU_RELAY_PORT / AIDOU_RELAY_HOST / AIDOU_RELAY_BASE）。

**验证**：
- `node --check` OK。
- mock `/tmp/aidtest/relay_scenario.js` 4 场景（auto-mobile / auto-desktop / env=0 / env=1）PASS：移动 UA→中转 URL；桌面 UA→直链；env=0 直链；env=1 中转；中转 200 CT `application/vnd.apple.mpegurl`、ACAO `*`、相对分片与 `URI=` 绝对化、health `aidou-ok`、OPTIONS 204、HEAD 200、非白名单 host/非 `/api/m3u8/` 403、上游看到桌面 UA。
- 真网 `/tmp/aidtest/relay_real.js`：detail 73123 → playId `https://w18.aida5.buzz/api/m3u8/d043318f526a5b6ca3ed7786f8725354.m3u8?token=…`；桌面 UA 上下文 → mode=direct（上游 200/250622B）；移动 UA 上下文 → mode=relay，取中转 200/250622B、CT `application/vnd.apple.mpegurl`、ACAO `*`，日志 `[relay] m3u8 ok status=200 bytes=250622 segs=2443`。
- 推送 Contents API PUT（远端 sha `01d99471583a932010f044e87226c5f4e991df17` 21551B）→ commit `26b2f8c74fb35ef583946de91ad2fa7e0f90bf3e`、blob `c44b9bd30ee83db4b999f81cb960fc8364abbd6b` 33927B；API 回读 9 标记全 True、本地==远端；`git fetch https://js.xiray.cc.cd/https://github.com/f1161291/OmniBox-Spider.git main --depth=1 && git reset --hard FETCH_HEAD` 对齐 HEAD 26b2f8c。
- 提醒：宿主按 @version 缓存需删源重新导入；日志应见 `[play] v=1.6.6 mode=relay reason=ua-mobile …`（桌面 Chrome 则 `mode=direct reason=ua-desktop`）；若中转端口被防火墙/容器网络挡 → 设 `AIDOU_RELAY_BASE`/`AIDOU_RELAY_PORT`；桌面浏览器直接播无需端口（可 `AIDOU_RELAY=0` 强制直链）。
-
- v1.6.7 补丁（commit `7d19fe6419c0d62cc4c9420e7f1a77627e883a3f`，blob `04688e840845f49eb1def8ce87f6930de7459d59`，33998B）：用户（m31656）「没必要时不要走中转」→ `relayDecision` 的 `ua-unknown` 改为 `relay:false` 直链，只有明确识别出移动/抓取类 UA 才起中转（env `AIDOU_RELAY=1` 仍可强制）；mock `/tmp/aidtest/relay_scenario.js` 6 场景（auto-mobile/auto-tarpit/env-1 → 中转；auto-desktop/auto-unknown/env-0 → 直链且不监听端口）全 PASS；真网/回读一致，git HEAD `7d19fe6`。桌面/UA 未知场景下 `ensureRelayServer()` 不会被调用，不会占用 10010 端口。
- v1.6.8 补丁（commit `9a5bd4f9a5842e76e81f84c8f8597febc17a94ae`，blob `d4f7e8a9b8572cb93eddd51283920e417ce6e0ea`，41673B）：**根因不是网络/UA/WAF，而是站点 m3u8 清单把 `#EXT-X-KEY` 写成相对 URI 且不写 IV**（`#EXT-X-KEY:METHOD=AES-128,URI="/api/m3u8/md5/<hash>.php"`，段是绝对 URL），部分宿主播放器（严格 hls.js 配置/原生播放器）无法解析 → 一直转圈；桌面直链在脚本探活里 200 只是因为脚本自己不带播放器解析。修法：`play` 在 `mode=direct` 且 `reason!=='env-off'` 时先 `inspectPlaylist(m3u8Url)` 抓清单（相对 KEY URI / 相对段行 / AES 无 IV → need），命中才起本地中转并用 `normalizePlaylist(text, baseUrl, relayBase)` 回发**规范化清单**：KEY URI 绝对化 + 每段前显式 `IV=0x<32hex seq+idx>` + 段行改指 `${relayBase}/aidou/seg?u=<base64url>`；新增 `/aidou/seg` 路由用 `streamSegment` 流式转发分片（桌面 UA 拉上游、透传 Range/Content-Length/Content-Range、CT `video/mp2t`、HEAD、res close 销毁上游、私有 host 403、失败 502）；CORS 改为 **回显 Origin + `Access-Control-Allow-Credentials: true`**（无 Origin 才 `*`）——西瓜 v1.0.3 已验证宿主浏览器对带凭证的 `ACAO: *` 会拒；中转模式 header 只留 UA（去掉 Referer/Origin，避免宿主透传坏 CORS）。
  - 验证：`node --check`（1003 行 41649B）；mock `/tmp/aidtest/v168_test.js`（desktop UA + 相对 KEY 清单 → `inspect need=1 why=rel-uri+no-iv segs=2` → relay，清单 200 `application/vnd.apple.mpegurl` + `ACAO=<origin>` + `ACAC=true`，KEY 绝对化、IV `0x000…000/0x000…001`、段 URL 指向 `/aidou/seg`；health 200 `aidou-ok`；私有 host seg 403）；真网 `/tmp/aidtest/v168_real.js`（71843 → 411 段 411 IV，`seg0` 200 `video/mp2t` 392928B、Range 206 `bytes 0-1023/392928`、HEAD 200）；`/tmp/aidtest/v168_iv.js` 用回发清单的 IV 解 seg0/1/2 → TS sync 2090/2090、2826/2826、2315/2315 首字节 `47 40 11 10/11/12`（IV=媒体序号正确）；`/tmp/aidtest/v168_matrix.js`：default rel→relay、ok→direct；`AIDOU_RELAY=0` 均 direct；mobile 均 relay；`AIDOU_RELAY=1` 均 relay。
  - 推送：Contents API PUT（远端 v1.6.7 sha `04688e840845f49eb1def8ce87f6930de7459d59`）→ commit `9a5bd4f`；API 回读 remote==local True；`git fetch https://js.xiray.cc.cd/https://github.com/f1161291/OmniBox-Spider.git main --depth=1 && git reset --hard FETCH_HEAD` 对齐。
  - 提醒：宿主删源重新导入；日志应见 `[play] inspect need=1 why=rel-uri+no-iv …` → `[play] v=1.6.8 mode=relay reason=m3u8-rel-uri+no-iv` → `[relay] m3u8 ok … segs=411 ivKeys=411`。

## #150 红果短剧 App 官方接口版（hongguo-web 提取）：单文件内嵌 307KB 六头签名器 + 匿名设备注册 + 纯 JS CENC 解密 + 同进程本地 /stream 服务

**背景**：用户（m32057）「提取 https://github.com/sunnysky123/hongguo-web 中的红果短剧，/omnibox-spider 重写脚本，不管仓库中的红果脚本」。仓库 `sunnysky123/hongguo-web` 是自托管 Node.js 播放器（server/src/…，package.json v1.4.2，纯 JS 签名 + CENC 解密，零第三方依赖），已下载到 `/tmp/hgweb`；仓库里原有的 `短剧/红果.js`（v2.4.9，@name 红果短剧，HG_PROXY_PORT 10008）**未改动**，新脚本另起名 `短剧/红果短剧Web.js`（@name 红果短剧Web，v1.0.0）。

**hongguo-web 架构（读代码得出，打包只需这些）**：
- 上游：`HONGGUO_HOST` 默认 `api5-normal-sinfonlinea.fqnovel.com`；base_query {aid:8662, app_name:novelread, version_code:72232, version_name:7.2.2.32, channel:audit, device_platform:android, device_type:audit-windows, os_version:12, update_version_code:72232}；session_headers {user-agent:hongguo-web/1.0, x-tt-store-region:cn-sh, x-tt-store-region-src:uid, passport-sdk-version:5051452, sdk-version:2}；JSON body 时 `x-ss-stub`=MD5 大写。
- `core/thl-sign.js`（307KB，vendor 自 never88gone/THLRedGuo，GPL-3.0-only）导 `{sign(url, body, epoch, device)}` 返回六头 x-gorgon/x-khronos/x-ladon/x-argus/x-helios/x-medusa；`core/pure-sign.js` 需要 Node sm3（`crypto.getHashes().includes('sm3')`，Node 24 满足），提供 `sign`/`branchOf`/`branchV5`/`signPlaybackV5`。
- `service/client.js`（52KB）：`apiOnce(method, pathname, body, extraQuery, signed)` 拼 base_query + `_rticket`，signed 时 khronos=floor(now/1000)、`branchOf(url,data,khronos)===1` 则 rticket+1 重签 ≤32 次；列表/搜索/详情/榜单/筛选都在这（`rankPage(board,limit,offset)`→{items,hasMore,nextOffset}；`latestPage(genre,onlyToday,maxItems,refresh,seenIds,skip)`→Page{items,hasMore,nextSkip}；`browsePage(genre,opts,seenIds,skip)` limit≤120；`searchPage(query,limit,skip)`；`filters(genre)`→rows；`getEpisodes(seriesId)`→{meta,episodes}）。
- 播放取址 `service/app-source.js`：`fetch(vid, quality, opts)` 走 `multi_video_model/v1`（b 域名 `api5-normal-sinfonlineb.fqnovel.com`，V5_PLAYER_UA `com.phoenix.read/73932 (...)`，签名只用 x-khronos/x-helios/x-medusa）→ fallback_api 二次 → video_tab → 旧 `player/v1`；身份来自 `service/playback-device.js`（`log5-applog-lf.fqnovel.com/service/2/device_register/` ttEncrypt 匿名设备注册）；track 里 `spadeA`+`encrypt`。
- 解密 `service/stream.js`：`ensureDecrypted(vid, quality, opts)` → `videoTrack` → 下载密文 mp4 到 `<vid>_best.raw.mp4` → `offlineDecrypt(spadeA, raw, raw)`（`core/mp4.js` 51KB + `core/spade.js` 4.8KB 纯 JS CENC 解壳）→ 缓存 `<vid>_best.play.mp4`；`cacheDir()` 取 env `HONGGUO_STREAM_CACHE` 或 `Config.str('runtime.data_dir')` 否则 `server/stream-cache`。
- `service/res.js`：`streamFile(req,res,file,vid,filename)` 支持 Range（206 + `Content-Range: bytes s-e/size`、`Accept-Ranges: bytes`、CORS `*`、`Content-Disposition inline; filename=...; filename*=UTF-8''…`、416 当 end<start）；`fail`/`json` 等。
- 模块间 require 关系是固定的 ~20 个文件（util/{json,log,common,config,crypto,http,season}、core/{keystore,device,safeguards,spade,thl-sign,pure-sign,mp4}、service/{playback-device,upstream-guard,app-source,client,res,stream}），相对路径 + node 内置，无环。

**打包成单文件（`/tmp/hgweb/build/build.js` + `adapter.js`）**：
- Node 端 `build.js` 读 20 个模块源码 → `__HG_MODS["util/json"] = function (module, exports, require, __filename, __dirname) { ...原源码... }`，`__hgLoad(id)` 带缓存、`__hgResolve` 解析相对路径、`require` 对 `node:` 前缀剥离、builtin 直通 `__hgNodeRequire`，`url` 返回真模块或 `{URL: globalThis.URL}` 兜底（`util/http.js` 里的 `const { URL } = require('url')` 改成全局兜底）。
- 必须打的 3 个补丁（build.js 里 assert needle 出现次数）：
  1. `util/config.js` 的 `const CFG = load();` → `const CFG = {…config.json 去掉 `_` 注释键后…};`（不再读文件）；
  2. `core/keystore.js` 的 `const KEYS_FILE = path.join('server', 'config', 'apikeys.json');` → `path.join(require('os').tmpdir(), 'hongguo-web-apikeys.json')`（device_id 落盘到系统临时目录）；
  3. `util/http.js` 的 `require('url')` → 全局 URL 兜底。
- `util/log.js` 的 info/warn 是写 `process.stdout` 的——**加载 `util/log` 之后立刻覆盖** `__hgLogMod.info/warn/error` 走 `hgLog()`（stderr 双写 + `OmniBox.log(level, text)` fire-and-forget），否则宿主 stdout 里的 JSON 被污染；模块内对 Log 全是 `Log.info(...)` 属性调用、无解构，覆盖有效。
- 生成后 20 个 `__HG_MODS` + 适配层，约 8046 行 / 581965 B（文件头注释写 @name 红果短剧Web、@author OmniBox、@version 1.0.0、@description、env 列表、@downloadURL、@dependencies；**第一次构建漏了 @version，靠 grep 查出来补上**——交付前必须检查版本注解确实写进生成文件，而不是只写在 build.js 的 VERSION 常量里）。
- 适配层（adapter.js）里 `const __hgVersion='1.0.0'; const __hgTag='红果短剧Web'; const __hgFlag='红果短剧'; const __hgPageSize=24;`；`hgLog(level, method, message)` 输出 `[红果短剧Web][method] msg`（stderr `[info] …` + OmniBox.log）；`__hgLoad` 加载 client/stream/res 后 `HGClient`/`HGStream`/`HGRes`。

**OmniBox 5 个 handler（adapter.js）**：
- `home`：`Promise.allSettled([Client.latest('short_play', false, 24), Client.filters('short_play'), Client.filters('comic_series'), Client.filters('ai_series')])`；`class` 9 项：`latest_short_play/latest_comic_series/latest_ai_series`（短剧·最新/漫剧·最新/AI短剧·最新）、`rank_hot/rank_recommend/rank_new`（漫剧热播榜/漫剧推荐榜/漫剧新剧榜）、`browse_short_play/browse_comic_series/browse_ai_series`（短剧·筛选/漫剧·筛选/AI短剧·筛选）；`filters` 以 `browse_<genre>` 为键（buildFilterRows 映射 `category_dim_theme→theme, category_dim_role→setting, category_dim_epoch→background, sort→sort, gender→gender, online_time→days`，非 sort 行加 `{name:'全部',value:''}`，sort 行 `init=第一项`，**只保留 theme/setting/background/sort/gender/days 六行**——comic_series 的 art_style/content_type/update_status 行丢弃，否则 browsePage 收不到）；`list` 用 mapVod（vod_remarks `全N集 · 今日上新`，vod_subtitle 取 category/tags，vod_douban_score=score）。
- `category(params, context)`：`categoryId` 分派 `rank_*`→`Client.rankPage(board, 24, (page-1)*24)`、`latest_*`→`fetchLatestPage(genre, page)`、`browse_*`→`fetchBrowsePage(genre, opts, page)`（opts 从 params.filters `__hgPick`：theme/category_dim_theme、setting/category_dim_role、background/category_dim_epoch、sort、gender、days/online_time、status/creation_status）；其它 id 回退 latest short_play；`pagecount = hasMore ? page+1 : page`，`total = (page-1)*24 + list.length + (hasMore?1:0)`；失败返回 `{page,pagecount:page,total:0,list:[]}`。
  - **分页去重**：上游 offset 分页偶发把上页条目再回传（latest 实测 p1→p2 dup 1）。对第 2 页起改为「从 0 累计 need 条再切片」（Page 内部 seenSet 去重）：`fetchLatestPage`（need=skip+24，need<=360 时 `latestPage(genre,false,need,false,null,0)` 取 `slice(skip,need)`；hasMore：items.length>need→true；==need→acc.hasMore；否则回退 offset）；`fetchBrowsePage`（need<=120 才累计，browsePage limit≤120，否则 offset）。限制：上游跨调用漂移仍可能偶发重复（统计 p4 有一次 7），无状态无法彻底消除，host 通常按 vod_id 去重。
- `detail`：`id = params.videoId|video_id|vod_id|id|ids`；`Client.getEpisodes(id)` → `meta`（series_id,title,abstract,copyright,episode_cnt,status,play_cnt,followed_cnt,create_time,cover,category[],tags[],celebrities[]）+ `episodes[{index,vid,title,duration,...}]`；输出 `vod_play_sources:[{name:'红果短剧', episodes:[{name:'第N集', playId: String(ep.vid)}]}]` + legacy `vod_play_from:'红果短剧'`、`vod_play_url`（`第1集$vid1#第2集$vid2#...`）；`vod_year` 由 create_time 推（`__hgYear`），`vod_remarks` `完结 · 全176集`，`vod_content` abstract，`vod_douban_score` score，`type_name` category；无集返回 `{list:[]}`；playId 是纯数字 vid，可直接进 play。
- `search`：`Client.searchPage(keyword, 24, (page-1)*24)`（Page 内部从 0 累计切片，去重没有 latest 的 offset 问题）；字段映射同上。
- `play(params, context)`：`playId` 可带 `#`/`$`/`?` 截断；校验 `/^\d{1,30}$/`；`__hgEnsureServer()` 起本地 http 服务 → `__hgStreamBase(context, port)` 拼 `http://<hostname>:<port>/stream?vid=<vid>&q=best`；返回 `{url, urls:[{name:'播放',url}], flag:'红果短剧', header:{User-Agent: 桌面 Chrome, Referer: https://www.hongguo.com/}, parse:0}`；bad playId 返回 `{url:'',urls:[],flag,header:{},parse:0}`。
  - 本地流服务：`__hgListen(host, port)` 包 `http.createServer` 监听（`HONGGUO_WEB_HOST||'0.0.0.0'`，`HONGGUO_WEB_PORT` 默认 10011，被占 10012..10021，再不行 port 0 随机；listen 成功后用 `srv.address().port` 回填 realPort——**必须先 address() 再拼 URL，否则 port 0 时 URL 里是 `:0`**）；`srv.unref()`；EADDRINUSE 时 `__hgProbeHealth(port)` 请求 `http://127.0.0.1:port/hg/health` 看是否本脚本已起的实例（`/hg/health` 回 `hongguo-web-ok`），是则复用端口；`__hgStreamBase(context, port)`：`HONGGUO_WEB_BASE` → `HOST_IP`/`HONGGUO_WEB_PUBLIC_HOST` → `context.headers.host/Host` 去端口取 hostname → `context.baseURL` → `detectLanIp()`（os.networkInterfaces 首个非 127/169.254 的 IPv4）→ 127.0.0.1，端口强制用自身端口；/stream handler：`vid` 必填（或 `series_id`+`ep` 先 getEpisodes 查 vid），`q` 默认 `best`，`Stream.ensureDecrypted(vid,q)` → `Res.streamFile(req,res,file,vid,filename)`，BVC2_ONLY 错误回 415 `{code:'BVC2_ONLY'}`；OPTIONS 204；CORS `*`；其它路径 404。
  - 日志：`[红果短剧Web][play] vid=… url=…`、`[stream] listening 0.0.0.0:10011 path=/stream`（复用已有实例也打）、`[hgweb] …` 转写。

**验证数据**：
- `node --check` OK（8046 行 / 581965 B）；`grep @version` = `// @version 1.0.0`。
- `/tmp/hgweb/build/test_local.js`（沙箱 `require` 直接调导出 handler，`HONGGUO_WEB_PORT=0`）：**stdout 0 字节**（日志全在 stderr + SDKLOG 双行）；home class 9、list 24、filterKeys 3、首条「慈母觉醒，重获新生」；filters 行数 theme27/setting75/background18/sort3/gender3/days5（comic/ai theme27/setting88/background34）；rank_hot 首条「谁让这个文盲修仙的第八季」pagecount 2 total 25；browse_short_play theme=cate_9165 sort=hot_score 首条「极限营救，谁也别碰我女儿」745ms；latest_short_play p2 24 条；detail 7717982127119141950 → 176 集「完结 · 全176集」「红果短剧」，ep0 playId 7717982131179228185；search 修仙首条「灵葫仙缘：凡夫问道」(5118ms)；play → `http://127.0.0.1:41927/stream?vid=7717982131179228185&q=best`；**stream Range 0-65535 → 206、len 65536、`Content-Range: bytes 0-65535/13700211`、CT video/mp4、ACAO `*`、magic `....ftypisom....`**；Range 0-1023 → 206 1024。
- `/tmp/hgweb/build/test2.js`：child 占 10011（真实监听）→ `CHILD_PLAY http://192.168.1.5:10011/stream?...`；父进程同 10011 → 复用已有实例；`HONGGUO_WEB_BASE=http://mynas.example:28888/relay/` → URL 前缀替换；`HOST_IP=192.168.1.77` → `http://192.168.1.77:10011/stream`；unknown category 回退 latest；bad playId → 空结构。
- `/tmp/hgweb/build/shape.js`：detail vod 字段 `vod_id,vod_name,vod_pic,vod_content,vod_year,vod_remarks,vod_douban_score,type_name,vod_play_sources,vod_play_from,vod_play_url`；sources n=176 e0 `第1集/7717982131179228185`；legacy `红果短剧` 4467 字符；`play59` → `http://10.0.0.5:33639/stream?vid=7717982167883582489&q=best`，flag 红果短剧，header UA+Referer，parse 0（`10.0.0.5` 是 context.headers.host 的 hostname，端口强制自身端口）。
- 缓存：`/tmp/hongguo-web-stream-cache/7717982131179228185_best.play.mp4` 13700211B；`/tmp/hongguo-web-apikeys.json` `{"keys":[],"device_id":"9522760309073676"}`。
- 跨页 dup 统计（latest）：p1..p5 反复多次：0/1/0/0、0/1/0/0、0/7/0/0 等 → 偶发，接受。

**推送**：Contents API PUT（新文件 GET 404 → 无 sha）→ commit `da4c7240dddc5c54dd9364decdeef8bb11464b44`、blob `f3bbba64a114e51c89c632cea2a28ed4b6ef2410`、size 581965；`raw.githubusercontent.com` 与 `js.xiray.cc.cd` 回读 cmp EQUAL；`git fetch https://js.xiray.cc.cd/https://github.com/f1161291/OmniBox-Spider.git main --depth=1 && git reset --hard FETCH_HEAD` → HEAD da4c724。脚本 `build/push_hgweb.py`、`readback.py`（API contents 读取大文件会 IncompleteRead，改用 raw URL 下载比较）。
- 提醒：宿主按 @version 缓存 → 需删源重新导入；第一次播放会先下载+解密整集 mp4（缓存到 tmp，约 13MB 级）再出流，有等待属正常；日志见 `[红果短剧Web][home]/[category]/[detail]/[search]/[play]` 与 `[stream] listening …`；如果宿主与播放器不同机（TVBox 等）需设 `HONGGUO_WEB_BASE` 或 `HOST_IP`；端口被占会自动换（10011→10012…），URL 随实际端口。

**v1.0.1 补丁（用户 m32769「不暴露端口可行吗？」）**：完全不开监听做不到（上游 mp4 是 CENC 加密，浏览器/TVBox 不能播；data URL 十几 MB 不现实），但「不对外暴露」可以：
- `__hgEnsureServer` 监听地址改为：`HONGGUO_WEB_HOST/HONGGUO_WEB_LISTEN` 显式设 → 用它；否则 `__hgExplicitPublic()`（`HONGGUO_WEB_PUBLIC_HOST/HONGGUO_WEB_HOSTNAME/HONGGUO_HOST_IP/HOST_IP/HONGGUO_WEB_BASE` 任一非空）→ `0.0.0.0`；否则 **`127.0.0.1`**（默认只监听回环）。
- `__hgStreamBase`：无显式 public 环境变量且实际绑定是回环（`__hgIsLoopback(__hgBindHost)`，`__hgBindHost` 在 listen 前记录）时，播放 URL 强制 `http://127.0.0.1:<port>`（不再用 context.headers.host）；否则照旧走 context host → LAN IP。
- 日志 `listening 127.0.0.1:10011 (localhost only) path=/stream` / `(all interfaces)` 便于一眼确认。
- 实测：默认（context host 192.168.1.5:3081）→ 监听 127.0.0.1、URL 127.0.0.1:port；LAN 地址 `172.23.0.2:port` connect → ECONNREFUSED、127.0.0.1 connect OK；Range 206 1024B `video/mp4` `bytes 0-1023/13700211`。PUBLIC_HOST=192.168.1.5 → 0.0.0.0 + URL 用 192.168.1.5；HOST_IP=10.0.0.5 同理；HONGGUO_WEB_HOST=0.0.0.0 → 0.0.0.0 + 用 context host。回归 test_local 全绿（home/cat_rank/cat_browse/cat_latest_p2/detail/search/play/stream_range 206）。
- 推送：Contents API PUT（sha=旧 blob `f3bbba64…`；计算本地 git blob sha1 不能直接当 update 的 sha，会 409）→ commit `b1bde360a29e08ae7b2ebbf93d0dd410f09ec03c`、blob `d9b27c346c97c33c20f3590fc8f033e743dbc27b`、size 583078；raw 回读 cmp EQUAL；git reset 到 b1bde36。
- 提醒：同机浏览器（OmniBox Web 与脚本同机）默认回环即可；宿主在 NAS/服务器而浏览器在别的机器（或 TVBox）时，设 `HONGGUO_WEB_PUBLIC_HOST`/`HOST_IP`（自动 0.0.0.0）或 `HONGGUO_WEB_BASE`（反代/端口映射整段覆盖）；若前端（HTTPS）与流服务不同源，localhost 属安全上下文例外，LAN 明文则可能被混合内容拦截。

**v1.0.2 补丁（用户 m32846「10011改成10001」）**：默认流服务端口从 10011 改为 **10001**。
- 改 `adapter.js` 里 `base = 10011;` → `base = 10001;`，`build.js` 头注释三处 10011→10001，VERSION 1.0.2。
- 实测（不设 HONGGUO_WEB_PORT）：`listening 127.0.0.1:10001 (localhost only)`、play URL `http://127.0.0.1:10001/stream?vid=7717982131179228185&q=best`、Range 0-1023 → 206 / 1024B / video/mp4 / `bytes 0-1023/13700211`。
- 推送 commit `2cc6e3ea0fee8b49a7456204dc4947d69c5580f3`、blob `84f455e7400858144a086aaec0cea6b7622b39e7`、size 583080；raw 回读 EQUAL；git reset 到 2cc6e3e。
- Docker 映射跟着改：`-p 10001:10001`；若仍想用宿主其它端口，设 `HONGGUO_WEB_BASE=http://<主机IP>:<主机端口>`。

**v1.0.3 补丁（用户 m32869「已经暴露 10001 端口还是报错」）**：日志 `[红果短剧Web][play] vid=... url=http://127.0.0.1:10001/stream?...`。根因：v1.0.1/1.0.2 默认只监听 127.0.0.1（Docker 里 127.0.0.1 是容器自身回环，端口映射打到容器 eth0，连不上）且 URL 主机强制 127.0.0.1。
- 加 `__hgCtxHostRaw(context)`（Host/x-forwarded-host/baseURL 取 hostname）、`__hgInContainer()`（`/.dockerenv`、`/run/.containerenv`、`/proc/1/cgroup` 含 docker/kubepods/containerd/lxc/podman、`KUBERNETES_SERVICE_HOST`/`container` env）、`__hgNeedExternal(context)`（显式 public env / context host 非回环 / 容器）与 `__hgRebindExternal(port)`（已绑回环时重绑 0.0.0.0）。Preamble 增加 `__hgNodeFs = require('fs')`。
- `__hgEnsureServer(context)`：按 where 决定 0.0.0.0/127.0.0.1；日志加 `mode=container|ctx:<host>|public-env|env|loopback`；play 日志加 `ctxHost=... bind=... container=1`。
- 实测（沙箱 `/.dockerenv` 存在）：ctx 127.0.0.1:3081 → `listening 0.0.0.0:10001 (all interfaces) mode=container`、URL `http://127.0.0.1:10001/stream?...`、Range 206 `bytes 0-1023/13700211` `video/mp4`；ctx 192.168.1.5:3081 → URL `http://192.168.1.5:10001/...`；`HONGGUO_WEB_HOST=127.0.0.1` → 回环；`HONGGUO_WEB_PUBLIC_HOST=10.0.0.5` → 0.0.0.0 + URL 10.0.0.5。推送 commit `97d3a2bf6f2f09c08df42ed027f5fdca792f18d3`、blob `ec6a8b37da8a02d7af9c9b098815276987eb876d`、size 586287。
- 但用户随即发现头注释仍写「默认 127.0.0.1（只监听回环…）」→ 见 v1.0.4。

**v1.0.4 补丁（用户 m32952 贴出头注释两行 + 要求「默认 0.0.0.0」）**：流服务默认监听地址直接改为 **0.0.0.0**（所有网卡）。
- `__hgEnsureServer` 简化为 `const host = hostEnv !== '' ? hostEnv : '0.0.0.0';`（`why = hostEnv !== '' ? 'env' : 'default'`）；`HONGGUO_WEB_HOST/HONGGUO_WEB_LISTEN=127.0.0.1` 才只监听回环。
- 头注释同步：`HONGGUO_WEB_HOST 本地流服务监听地址，默认 0.0.0.0（所有网卡）；设 127.0.0.1 则只监听回环`；`HONGGUO_WEB_PUBLIC_HOST 本地流服务对外主机名（不设时用宿主请求 Host 里的主机名…）`；首段「默认 0.0.0.0:10001」。
- 实测：默认（不设 HONGGUO_WEB_HOST）→ `listening 0.0.0.0:10001 (all interfaces) mode=default`，ctx 127.0.0.1 → URL `http://127.0.0.1:10001/...` Range 206；ctx 192.168.1.5 → URL `http://192.168.1.5:10001/...`；`HONGGUO_WEB_HOST=127.0.0.1` → `127.0.0.1:<port> mode=env`。`test_local.js` 全绿（home 9 class/24 list、rank_hot 24、browse 24、latest p2 24、detail 176 集、search 24、play/Stream 206 65536 ftypisom）。`node --check` OK，540222 chars / 8132 行。
- 推送 commit `8d8522097387d7d9f9efa342a9373a1bde15e12e`、blob `80be200498f4c8e4fd596d4a5e194ebe25d134b6`、size 585688；API 回读 equal True；git reset 到 8d85220。
- 提醒：Docker 需 `-p 10001:10001`；宿主按 @version 缓存，删源重新导入加载 v1.0.4。

**v1.1.0（用户 m33012「短剧-漫剧-AI三大类，需要二级分类」）**：首页分类改为三大类 + 二级分类。
- `__hgClasses` 从 9 个平铺分类改为 3 个：`[{type_id:'short_play',type_name:'短剧'},{type_id:'comic_series',type_name:'漫剧'},{type_id:'ai_series',type_name:'AI短剧'}]`，新增 `__hgGenres = ['short_play','comic_series','ai_series']`。
- `home().filters` 的 key 由 `browse_<genre>` 改为 genre 本身（与 class type_id 对齐，宿主分类页才认得）；`__hgFilterKey` 补 `creation_status:'status'`；新增 `__hgFilterName` 把筛选行名改成短名：`theme→二级分类`、`setting→设定`、`background→背景`、`sort→排序`、`gender→受众`、`days→时间`、`status→状态`（theme 行即二级分类入口，26 个主题 + 「全部」= 27 项）。
- `category()` 新增 `__hgGenres.indexOf(cid) >= 0` 分支：一级分类默认走 `fetchBrowsePage(cid, opts, page)`（sort 默认 online_time）；传 `filters.theme` 等走 browsePage 筛选；旧 id（rank_/latest_/browse_）保留兼容。`__hgPick(filters, ['theme','category_dim_theme'])` 等映射不变。
- 实测（test_v110.js）：class 3 项 `short_play|短剧 / comic_series|漫剧 / ai_series|AI短剧`；filters 3 组（short_play: theme:二级分类:27、setting:设定:75、background:背景:18、sort:排序:3、gender:受众:3、days:时间:5；comic/ai 多 status:状态:3、setting:88、background:34）；category short_play p1 24 条首条「慈母觉醒，重获新生」、p2 24 条首条「她的秘密被掀开」；short_play+theme cate_9165 → 24 条「寄身江湖」；comic_series+sort hot_score → 「谁让这个文盲修仙的第八季」；ai_series 首条「一碗热饭，后妈予我星光」。
- test_local.js 回归全绿（class=3、filterKeys=3、detail 176 集、search 24、play Range 206 65536 ftypisom）。node --check OK，540931 chars / 8154 行。
- 推送 commit `9c6db9d7bc933c5fff4123f5a5c5c040ea0e913f`、blob `08076ed794b0192a6e2bfa9f64349e6485ad1480`、size 586575；API 回读 equal True；git reset 9c6db9d。新增 /tmp/hgweb/build/push_retry.py（GET sha + PUT 各带重试，避免网络 IncompleteRead）。
- OmniBox 的 class 是平铺接口（无层级字段），二级分类沿用 51吃瓜 的约定：放进 `home().filters[分类id]` 的一行（key theme / name 二级分类），宿主分类页以下拉形式展示。

**v1.2.0（用户 m33105「明明反代了，HONGGUO_WEB_BASE 设了没生效，还是 http://box...:10001」）**：关键是「OmniBox 网页后台『环境变量』表」里的变量**不在脚本子进程的 `process.env` 里**，脚本用 `process.env.HONGGUO_WEB_BASE` 读不到（只有 `docker -e`/compose 的容器 env 才会进 process.env）。
- 根因：OmniBox 后台「环境变量」表是应用自己的配置表，必须用 SDK `OmniBox.getEnv(name)`（异步，返回字符串）读取——同仓库 `影视/网盘/影巢.js` 注释「OmniBox 脚本环境变量优先走 getEnv（后台『环境变量』表里配置）」。
- 修法：preamble 新增 `__HG_HOST_ENV_NAMES` 名单 + `__hgPreloadHostEnv()`：逐个名字，`process.env` 已有非空值就跳过（容器 env 优先），否则 `await OmniBox.getEnv(name)`，非空就写进 `process.env`；`HONGGUO_STREAM_CACHE` 比较特殊——它被默认值占位后，允许 getEnv 覆盖默认 tmpdir 值；全部处理完再补默认 stream cache 路径；成功的名字会打 `[红果短剧Web][env] getEnv 读取到: ...`。
- 顺序关键：适配层顶层 `const HGClient = __hgLoad('service/client')` 会在模块加载时就读 `process.env`（HOST / IDENTITY / USER_AGENT / SIGN_LIST / throttle 等），所以把适配层改注册为 `__HG_MODS['adapter']`，入口 handler 变成 `async function home(...) { return await (await __hgGetAdapter()).home(...) }`，`__hgGetAdapter()` 第一次调用先 `await __hgPreloadHostEnv()` 再 `__hgLoad('adapter')`（读 env 必须在 require client 之前）。
- 实测（/tmp/hgweb/envtest stub SDK，getEnv 只给 HONGGUO_WEB_BASE=https://hg.fizz.de5.net）：日志出现 `[env] getEnv 读取到: HONGGUO_WEB_BASE`，play 返回 `url=https://hg.fizz.de5.net/stream?vid=...&q=best`；`process.env.HONGGUO_WEB_BASE=http://192.168.1.5:10001` 时进程 env 胜出；getEnv reject 时脚本不崩、回退 ctx host；无 SDK 的 `test_local.js` 全绿（home 3 class / list 24、detail 旧巷有炊烟 41 集、stream 206 `bytes 0-65535/13700211`、`ftypisom`）。
- 推送 commit `2186bd41e28a96a3ecc3bbd63275f942ec9da867`、blob `6dfbd7a8f3ea6979bde159841d1aa2539b86e2e8`、size 591724、8267 行；API 回读 equal True；git reset 2186bd4。
- 提醒：OmniBox 网页「环境变量」里配的值不需要重启容器，下一次调用（新进程）就会生效；若同时设了容器 env，容器 env 优先。反代场景只需网页 env 配 `HONGGUO_WEB_BASE=https://<反代域名>`，play 就返回 https 直链。

**v1.2.1（诊断日志，commit 9abcf15、blob 316465e，592071 B）**：用户反馈设完环境变量依旧播放失败，日志里 `[play]` 行看不到版本/环境变量来源 → 所有入口日志加 `v=<版本>`（`home start`、`category`、`detail`、`search`、`play`），`__hgPreloadHostEnv()` 无论是否读到变量都打一行 `[红果短剧Web][env] getEnv=<0|1> loaded=<n>[ names=...] processBase=<...>`（stderr + OmniBox.log）。看 `v=` 可确认宿主是否真加载了新版（宿主按 @version 缓存，须删源重导），`getEnv=0` 表示该宿主 SDK 无此函数（应改用容器 env），`loaded=0` 表示后台「环境变量」表里没读到同名变量，`processBase=` 有值但 url 旧则是别的坑。

**v1.2.2（用户 m33313「你参考 红果.js 的 proxy 怎么写的」，commit 80a528f、blob 42aa9cf，597074 B / 8380 行）**：`视频加载失败` 的真根因在上游之外的宿主进程模型——**OmniBox 的 spider_runner 每个方法调用都是短命进程**，v1.0.4~1.2.1 的 `http.createServer` 在同一进程里起、`play()` 返回 JSON 后进程退出，server 也跟着死；每次 play 都重新 `listening 0.0.0.0:10001` 就是这个信号。用户实机验证：`docker exec omnibox node -e 'http.get("http://127.0.0.1:10001/hg/health")'` → `ECONNREFUSED`，`grep -i ":2711 " /proc/net/tcp` → `NO_LISTEN_10001`，宿主机 curl 连上后被 `Connection reset by peer`。
- 参考旧 `短剧/红果.js`（v2.4.9）：`IS_STREAM_PROCESS = process.argv.includes('--hg-stream')`；父调用 `spawn(process.execPath, [scriptPath, '--hg-stream', String(port)], { detached: true, stdio: logFd != null ? ['ignore', logFd, logFd] : 'ignore', env: process.env })` + `child.unref()`，子进程进 `--hg-stream` 分支 `startStreamServer(port)` 后常驻；没有 `__filename` 时放弃 spawn 回退同进程（旧脚本注释「宿主内嵌（vm/打包执行）时没有 __filename，spawn 必然失败」）。
- 本脚本的实现（build.js preamble + adapter.js）：
  - preamble 新增 `const __HG_STREAM_MODE = process.argv.indexOf('--hg-stream') >= 0`、`__HG_SCRIPT_PATH`（取 `__filename`，无则 `require.main.filename`）；`__HG_STREAM_MODE` 时把 `OmniBox = { log(){}, request:null }`（子进程不调宿主日志通道，避免挂起/重复）；`__hgPreloadHostEnv()` 的 `hasGet` 加 `!__HG_STREAM_MODE`（子进程直接继承父进程 env，不再 await getEnv）。
  - 入口尾部：`if (__HG_STREAM_MODE) { (async()=>{ await __hgPreloadHostEnv(); const ad=__hgLoad('adapter'); const port=await ad.__hgStartStreamServer(); stderr 'standalone pid=...'; setInterval(()=>{},1<<30); })() } else { runner.run(module.exports) }`。
  - adapter：`__hgSpawnStandalone(base)`（`__hgNodeRequire('child_process').spawn(process.execPath, [path.resolve(__HG_SCRIPT_PATH),'--hg-stream',String(base)], {detached:true, stdio: ['ignore', fd, fd] 到 `<os.tmpdir()>/hongguo-web-stream.log`, env: {...process.env, HONGGUO_WEB_PORT, HONGGUO_WEB_HOST, HONGGUO_WEB_CHILD:'1'}})` + `child.unref()`）；`__hgWaitHealth(port, 6000)`（250ms 轮询 `__hgProbeHealth`）；`__hgStartStreamServer()`（child 里 `__hgEnsureServer(null)`）。
  - `__hgEnsureServer` 在 listen 循环前：①`!__HG_STREAM_MODE` 时先 `__hgProbeHealth(base..base+2)` 命中则「复用已有实例 127.0.0.1:<port>」；②否则 spawn child 等 health 6s → 「独立流服务已就绪 127.0.0.1:<port> pid=…」并直接返回；spawn 失败（no-script-path/异常）或 6s 未就绪 → warn + 回退同进程监听（保留旧行为）。`HONGGUO_WEB_STREAM_SPAWN=0` 可禁用 spawn（测试）。play 日志追加 `scriptPath=<0|1>` 用来判断宿主是否提供 `__filename`（只有 1 才能 spawn）。
- 实测（沙箱 Node v24.19）：直接起子进程 `HONGGUO_WEB_PORT=39055 HONGGUO_WEB_HOST=127.0.0.1 node 红果短剧Web.js --hg-stream 39055` → 日志 `listening 127.0.0.1:39055 (localhost only)` + `standalone pid=…`，`/hg/health`→`hongguo-web-ok`，`/stream?vid=…&q=best` `Range bytes=0-1023`→`206 1024` 首字节 `....ftypisom`。`spawn_test2.js`（父 node require 脚本 + `mod.play({playId:7717982131179228185})`）→ 278ms 返回 `http://127.0.0.1:39058/stream?...`，日志 `[stream] spawned standalone stream pid=... port=39058 script=/workspace/...` + `独立流服务已就绪 …`，**父进程退出后** curl health 仍 `hongguo-web-ok`、Range 206 1024；`ps` 子系统 `PPID=1` 确认 detached 生效。`HONGGUO_WEB_PORT=0`（test_local.js）仍走同进程随机端口路径，回归 HOME/CAT/DETAIL/SEARCH/PLAY/STREAM 全绿（PLAY `http://127.0.0.1:42861`、STREAM 206 65536 `bytes 0-65535/13700211` `video/mp4`）。
- 部署面：用户反代 `hg.fizz.de5.net → 127.0.0.1:10001` 配置本身没问题，真正缺的是 10001 常驻服务；升级 v1.2.2 后删源重导即可，无需另起 hongguo-web 容器/不需要改反代。若日志 `scriptPath=0`（宿主无 `__filename`）则 spawn 走不通，只能回退同进程（那时才需要外部常驻服务）。

## #151 多多影视/多多追剧（dduotv01.top）3Q影视.js 适配：web-sign 过期（456 INVALID_LOGIN_USER）→ 自动从首页 index bundle 刷新；play 去 header 走直连

- 现象：`影视/采集/3Q影视.js`（v1.1.2，@name 3Q影视，注释写「多多追剧」）home/category/search/detail 全部空，直连 API 返回 `HTTP 456 {"code":456,"msg":"INVALID_LOGIN_USER","data":null,"error_code":456}`。
- 根因：站点前端 axios 拦截器给 `/api.php` 请求带静态请求头 `X-Client: 8f3d2a1c7b6e5d4c9a0b1f2e3d4c5b6a` + `web-sign: <16位hex>`，站点发版后 web-sign 变了（旧 `ddtvf65f3a83d6d9ad6f` → 新 `ddtvf65f3a83d8d9ad6f`，站点 bundle `assets/index-*.js` 里 `X-Client` 之后紧跟 `Me = "<sign>"`）。旧值在 3Q影视.js 里写死，所以全站 456。
- 修法（v1.1.3，最小改动）：
  - 常量 `SITE_CLIENT_FALLBACK` / `SITE_SIGN_FALLBACK`（新值）进 `config.headers`；
  - 新增 `refreshSiteCredentials()`：GET 首页 → 正则 `/src=["']([^"']*assets\/index-[^"']+\.js)["']/` → GET bundle → `/"X-Client"\s*:\s*"([^"]+)"[\s\S]{0,120}?=\s*"([^"]+)"/` 取 `[X-Client, web-sign]`；兜底 `["']web-sign["']\]?\s*=\s*([A-Za-z_$][\w$]*)` 取变量名再匹配赋值。成功后原地改 `config.headers`；
  - `apiGet()` 捕获 axios 错误，`response.status` ∈ 456/457/458 → 刷新签名后原 URL 重试一次；`probeHost()` 同样在 456 时刷新后重试 index/home（否则 `ensureActiveHost` 直接抛「未找到可用域名」，永远走不到 apiGet 的重试）；
  - wasm 缓存路径加 `os.tmpdir()` 与 `typeof __dirname === 'string'` 守卫（OmniBox 内嵌可能无 `__dirname`），下载后写 `__dirname` 优先、失败写 `os.tmpdir()`；
  - `play()` **不再返回 `header`**（去掉 `header: PLAY_HEADERS`，嗅探也不回填）——OmniBox 前端只有 header 非空时才把 URL 包成 `/api/spider-source/proxy-play`（单请求 30 秒超时），直连可避开代理超时与相对分片/相对 KEY 解析问题。各线路 CDN（BBA/qsvip/NBY/极速/暴风/CO蓝光/PAN1）实测无 header 请求 m3u8/mp4 全 200，且 CORS 允许（`*` 或回显）。
  - @version 1.1.2→1.1.3；@name 保持 `3Q影视`（此文件就是该站脚本，不新建重名文件）。
- 验证：stub 环境 Node v24.19 真网 `home`(4 类/25 条/filters 有) `category 电影 p1→pagecount 2 p2→3 24 条` `search 修仙 50 条` `detail 554 → 凡人修仙传，15 线路，首源 208 集` `play` 7 条线路（BBA/qsvip/NBY/站外极速/站外暴风/CO蓝光/PAN1）均得真实 URL、`parse 0`、无 `header` 字段。另用旧 web-sign 副本对 `home` 验证自动刷新：日志 `域名探测命中签名失效，尝试刷新站点签名 {"status":456}` → `站点签名已刷新 {...}` → 返回 4 类 25 条。
- 推送：Contents API PUT commit `737fa0dd24e85c417c5202c7e7aac6e9de1072bc`、blob `44b0d2dcde38e3ec7af52e9fa3df42bd78422306`、68498B；回读 remote==local；`git fetch https://js.xiray.cc.cd/https://github.com/f1161291/OmniBox-Spider.git main --depth=1 && git reset --hard FETCH_HEAD` HEAD `737fa0d`。
- 提醒：OmniBox 里删源重导该脚本（或等源刷新），日志 `[多多追剧]` 前缀；若再遇 456 日志会自刷新；web-sign 抓取失败时回退内置新值，仍可用。

## #152 718吃瓜 v1.0.0（718yule.com 站点适配，v2026-12-21）
- 站点：`https://www.718yule.com`，Typecho + Mirages 主题（`feer.hclaow.cn/usr/themes/Mirages/`），列表卡片 `article` + `Schema.org BlogPosting`；封面图床 `https://feer.hclaow.cn`（文章内 `<img data-pic="/718yule/...">`，封面在 `meta itemprop="image" content="/5202/..."`，相对路径要拼图床）。
- 12 分类 slug→中文：`daily-gossip` 每日吃瓜、`top-stories` 热门吃瓜、`contrast-reveal` 反差婊曝光、`week-top` 吃瓜TOP榜、`sexbook` 网黄合集、`AINSFW` AI成人短剧、`internet-celebrities` 抖音网红瓜、`trending-news` 社会热瓜、`model-photos` 微密圈、`fuli` 福利姬、`celebrity-scandals` 娱乐吃瓜、`entertainment-news` 娱乐圈爆料。
- 路由：首页 `/`（`/page/N/`，page-info 共 247 页）；分类 `/category/{slug}/`、`/category/{slug}/{page}/`；详情 `/archives/{vod_id}/`；搜索 `/search/{urlenc(kw)}/`（**只有第 1 页**，page-info 1/1，结果 12 条）；文章内直接 `<article>`。
- 详情页：`h1.post-title` 标题；`meta itemprop="image"` 封面；`meta name="description"` 简介；JSON-LD 里 Article/BlogPosting 的 `articleSection` 作 type_name；分集 = `<span class="index-menu-anchor" data-title="第一集">` + `div.dplayer[data-config]` JSON（`cfg.video.url2 || cfg.video.url || cfg.video_h265...`，JSON 内 `\u0026` 需还原成 `&`）；单视频文章 h2 是「常见问题」之类，**不能用 h2，只能统一 正片**，多集用 data-title。`vod_play_sources:[{name:'默认播放',episodes:[{name,playId}]}]` + `vod_play_from`/`vod_play_url`（原文 URL）双写。
- 播放：m3u8 在独立 CDN（如 `ws789.jdyxch.site/718yule/.../N/index.m3u8?_v=20211203&sign=<epoch>-<md5>-0-<md5>`），**相对** 分片 `0.ts` 与 AES-128 KEY `URI="enc.key"`（无 `#EXT-X-KEY` 绝对化需求）；同 URL 带 `sign` 才 200（去掉 sign 403），sign 首段是签发 epoch；实测 13 分钟以上仍 200。
- **CORS 关键实测**：Cloudflare 只在请求带 `Origin` **且** `Sec-Fetch-Mode: cors`（浏览器 XHR 默认带）时加 `Access-Control-Allow-Origin: *`；只带 Origin 不带 Sec-Fetch-Mode 时 m3u8 无 ACAO（曾误判为不可跨域）。enc.key 带 `Vary: Origin` + ACAO `*`；0.ts Range 206 + ACAO `*`。→ 浏览器直连可播，**play 返回 `parse:0` 且不带 `header`**（与 #151 一致，避免 OmniBox proxy-play 包一层）。
- **sign 时效兜底**：detail 的 playId 用 `718|<vod_id>|<分集index>|<原始m3u8>` 编码（`vod_play_url` 仍写原始 URL 兼容旧前端），`play()` 识别后重新 `fetchHtml('/archives/{id}/', {method, noCache:true})` 提取 `extractEpisodes` 取第 index 集最新链接（失败回退嵌入 URL）；普通 http(s) playId 直用。这样宿主缓存 detail 也不会拿到过期签名。
- 其它坑：`articleSection` 在一篇里可能出现两次（取最后一个）；`parsePageCount` 匹配 `/page-info` 的 `X/Y` 或 pageNum `max=`；页面请求走 https 时 `feer.hclaow.cn` 证书链 Node 校验失败（`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`）→ 页面抓取只抓 `www.718yule.com`，图片只返回 URL 不再请求；单文件分块 `edit` 写入（避免大 heredoc 乱码 token）。
- 验证（stub `NODE_PATH=/tmp/dduotv/stub` 真网）：home 12 类/37 条；category AINSFW p1 pagecount 3 total 90 list 30、p2 list 30；detail 23371 → 12 集（第一集…第十二集），detail 24056 → 单集「正片」；search 存在感 12 条 pagecount 1；play 刷新后 sign 时间更新且 `parse 0`、无 header；脚本 stdout 无输出（日志 OmniBox.log + stderr 双写）。
- 交付：新建 `影视/颜色/718吃瓜.js`（@name 718吃瓜 @version 1.0.0，543→558 行，21.9KB）→ Contents API PUT（新建，GET 404 无 sha）commit `a6ef3246b0ebc1c07d1281ca6eac93e31973eb9b`、blob `abe953da9d61b327b88230bcccff46a1057147fa`、size 21934；回读 remote==local；`git fetch https://js.xiray.cc.cd/... main --depth=1 && git reset --hard FETCH_HEAD` → HEAD a6ef324（此前工作区 `影视/采集/瓜子.js` 仅 mode 100755→100644，无内容差异，reset 即恢复）。
- 测试：/tmp/yule718test/{run1.js,out2.txt,err2.txt}；推送 /tmp/yule718test/push_yule.py。

## #153 718吃瓜 v1.0.1 封面不显示（XPic 加密封面 AES-256-CTR 解密内联）
- 用户反馈「不显示封面」。根因不是 URL 错：图床 `feer.hclaow.cn` 的封面是 Mirages 主题 `XPic` 插件加密图——**文件前 276 字节（0x114）是 24x24 占位 webp，真图是紧随其后的 AES-256-CTR 密文**（站点 xpic.js 在浏览器 fetch→`slice(0x114)`→CryptoJS AES CTR→Blob URL 渲染）。直接返回 URL 在 OmniBox 里只能看到 24x24 占位/白图。
- 另一坑：该图床证书链 2026 起走 Let's Encrypt `YE2` → `ISRG Root YE`（新根），Node 默认 CA 不信任（`curl` 不带 `-k` 报 `unable to get local issuer certificate`）；抓图统一走 `http://feer.hclaow.cn/...`（200 OK，image/webp），不走 TLS。
- 解密参数（从 `/usr/plugins/XPic/assets/xpic.js` 解混淆得到；`___key` 是 32 字符 UTF-8 作 AES-256 key，`___iv` 16 字符）：
  - key `K65xztwG4B3FKcJyHOz/QAWiUE+Nh6k2`，iv `rT/+upBDYhpGn05Q`
  - Node：`crypto.createDecipheriv('aes-256-ctr', Buffer.from(key,'utf8'), Buffer.from(iv,'utf8'))`，对 `buf.slice(276)` 解密，输出校验 `RIFF....WEBP`（真实尺寸 404x200、812x400 等）。
  - 提取 IV 的方法：在 Node `vm` 里带 Proxy stub(`document/navigator/window`) 跑 xpic.js，读 `ctx.___iv`；`___key` 为明文变量。
- 实现（v1.0.1，718吃瓜.js）：`coverOpts()`（`YULE718_COVER=data|url|off` 默认 data，`YULE718_COVER_CONCURRENCY` 默认 8，`YULE718_COVER_TIMEOUT` 默认 8000）、`sniffImageType`、`coverHttpUrl`（hclaow.cn→http）、`fetchCover`、`decryptCoverImage`、`resolveCover`（Map 缓存 data URI；失败回退原 URL）、`resolveCovers`（并发 + 日志 `封面内联 ok=/未解密=/总=`）；home/category/search 后 `await resolveCovers(list, method)`，detail `await resolveCover(pic)`。
- 验证：home 37/37 data 封面（JSON 2.68MB，1.36s），category 30/30（1.44s），search 12/12（1.18s），detail 封面 1/1（1.10s），play 仍刷新签名 parse=0；解密图 magic 正确。全站 43 张封面共 3.37MB（base64 约 4.49MB），单张 12KB~497KB。
- 推送：commit `76c07728b63bc0a4aa64eb730b097aab7a0e5a9d`、blob `b8ec3bb8cae310eae09ec0bc5451a7fc47453e89`、size 26746（688 行）；回读 remote==local；`git reset --hard FETCH_HEAD` HEAD 76c0772。
- 提醒：如嫌响应大/客户端不支持 data URI，可设 `YULE718_COVER=url`（回退原 URL，只显示占位）或 off；`YULE718_COVER_CONCURRENCY` 调并发。
- 测试：`/tmp/yule718test/{run2.js,out3.txt,err3.txt,dectest.js,getiv.js,worker.js}`；推送 `push_yule2.py`。

## #154 91PornAsia v1.0.1 列表封面模糊（改用 media_details.original_image 原图）
- 用户反馈（m35112）「91PornAsia 封面很模糊，详情页中的封面很高清」。实测站点 91porn.asia（WP REST）：
  - 脚本原 `fetchCovers` 用 `media?include=<ids>&per_page=100&_fields=id,source_url`，`source_url` 是 WP 的 `-scaled` 缩略图（实测 400×225、24KB）；
  - 详情页 meta `thumbnailUrl` 是 `-640x360`（640×360、48KB）；dplayer iframe poster 也是这个；详情页 og:image 仍是 scaled；
  - 原图（去掉 `-scaled` 后缀）实测 200（739×415、57KB），无更大变体（1024/1280/1920 均 404）；近 6 帖原图全部 200；
  - WP REST 的 media 响应里 `media_details.original_image` 是原图文件名（字符串，如 `…高潮.jpg`），首页 24 帖的 23 个 media 100% 带该字段；但 `_fields=…,media_details.original_image` 嵌套字段无效（需整个 `media_details`，24 条约 93KB、1.8s）。
- 改法：`fetchCovers` 的 `_fields` 改为 `id,source_url,media_details`；新增 `hdCoverUrl(m)`：取 `media_details.original_image`（字符串或 `.file`），用 `new URL(source_url)` 取同目录 `pathname.replace(/[^/]*$/,'')` + `encodeURIComponent(file)` 拼回；无 `original_image` 回退 source_url。home/category/search/detail 全部自动跟随（detail 的 `fetchCovers([featured_media])` 现在拿到原图，比详情页 640 还大）。
- 验证：home 24 条、search 16 条、cat p2 24 条；取 3 个 + detail 的 vod_pic 均 200（57516 image/webp、32443 image/jpeg、39816 image/webp）；`node --check` OK。
- 交付：`影视/颜色/91PornAsia.js` @version 1.0.0→1.0.1，`SCRIPT_VERSION` 同步；commit `a0e50614e76593fbdefb7794d68562c9083bbc71`、blob `a824babce68f356cc2d4b4ef0f06bcd2b0ba43ed`、size 23431；Contents API 回读 remote==local True；`git fetch https://js.xiray.cc.cd/... main --depth=1 && git reset --mixed FETCH_HEAD` → HEAD a0e5061（保留 `短剧/红果.js` 本地未提交改动）。
- 测试：`/tmp/p91a/{run.js,pic.js,out_new.log,err_new.log}`（NODE_PATH=/tmp/dduotv/stub）；推送 `/tmp/p91a/push91.py`。
- 备注：`raw.githubusercontent.com` 在本沙箱会挂起（60s+），回读用 Contents API（`content` base64）。`fetchCovers` 的 payload 由 ~1KB 涨到 ~93KB/页，属正常代价。

## #155 每日大赛 v1.0.7 主页封面不显示（2026-12 新卡片结构）
- 用户反馈（m35226）「每日大赛主页封面不显示，详情页封面正常」。实测 `https://anyone.lmxbpwjh.cc/` 已 **301 → `https://anyone.lfcnpwcz.cc/`**（新主域）。
- 根因：主页卡片结构变了——旧版封面在 `<script>loadBannerDirect('https://pic.gyezbp.cn/...')</script>`，新版（2026-12 起）为：
  - `<div class="blog-background" z-bg-loader-url="https://pic.utukdp.cn/upload_01/xiao/.../xxx.jpeg"></div>`
  - `<meta itemprop="image" content="https://pic.utukdp.cn/upload_01/xiao/.../xxx.jpeg">`（在 `<article>` 内、`<a>` 内）
  - `<meta itemprop="thumbnailUrl" content="...">` 同 URL；`<img>` 只在别处，卡片没有 `<script>loadBannerDirect`。
  - 图床 host 从 pic.gyezbp.cn 换成 **pic.utukdp.cn**（路径仍含 `/upload_01/`、`/xiao/` → 现有 `isCdnImg()` 命中，AES-128-CBC same key/iv `f5d965df75336270` / `97b60394abc2fbe1`，解密后 JPEG，实测 222560B→222551B）。
- 改动 `影视/颜色/每日大赛.js`：`parseList()` 封面取法加 `meta[itemprop=image]` 和 `z-bg-loader-url` 两个正则（前置），再兜底 `loadBannerDirect`、`<img src>`、`<img data-src>`；头注释同步；内置域名池加 `https://anyone.lfcnpwcz.cc`（新主域）；@version 1.0.6→1.0.7，SCRIPT_VERSION 同。
- 现象：主页 43 个 `<article>` 里只有 26 个有 `h2.post-card-title`（其余 16 个是空 `post-card-container` 骨架占位 + 1 个 `class="ad-item"` 广告），脚本按 title 过滤后仍是 26 条（与原行为一致）。
- 验证（stub `NODE_PATH=/tmp/dduotv/stub`，/tmp/mrds）：home list=26 pic 26/26 data:image；category `category/mrds` p1 list=27 pic 27/27（p2 0 条 pagecount1）；search 吃瓜 list=29 pic 29/29 pagecount2；detail 205816 有 1 线路、封面 data、play parse=0 m3u8（hls.wobiuy.cn，auth_key）；detail 207973/208062 是年度汇总/活动文无视频（0 线路）属正常。
- 交付：commit `3e06b7ae1378909c82f6de7c8ded42602ef60f6b`、blob `e5e8d4cfac49dd8e66caede0a5561b8e33405373`、30158B；Contents API 回读 equal True；`git fetch https://js.xiray.cc.cd/... && git reset --mixed FETCH_HEAD` → HEAD 3e06b7a（保留 `短剧/红果.js` 本地改动）。
- 测试/推送：/tmp/mrds/{home.html,run1.js,run2.js,run3.js,push.py}。

## #156 91西瓜 / 熊猫视频 同一后端 → 合并容灾（v1.1.0）+ 删除 熊猫视频.js
- 起因（m35379）：用户指出「91西瓜好像和熊猫视频是同一个网站」。实测确认同后端：
  - 91西瓜 API `https://xmjk.kphm88.com`，熊猫 API `https://spiderscloudcn2.51111666.com`，两边 `POST /getDataInit`、`POST /forward {command:"WEB_GET_ALL",languageType:"CN",content:""}` 返回**逐字节一致**（getDataInit 25 大类 + 9 个服务器映射全字段相同；WEB_GET_ALL 均 14849B，首条 id 52005）。
  - 前端入口域名不同（91xg.tv/www.xigua662.com vs xm66.tv→xiongmao17.com），数据源是同一套站群 JSON API（`forward` / `getDataInit`，命令 WEB_GET_ALL / WEB_GET_INFO / WEB_GET_INFO_DETAIL）。
  - getDataInit.menu0ListMap 25 项里 typeMid=1 的只有 3 个：1 传媒 / 2 视频 / 3 电影（各 8 叶子，叶子 id 6..29）；其余 typeMid=2 是图片/小说/赌博外链（href=123adpda.com）。
  - `WEB_GET_INFO` typeId 支持大类 1/2/3（传媒 count=12787 / 视频 20391 / 电影 16971）与叶子 6..29；play 线路前缀 `macVodLinkMap[vod_server_id].LINK_1/2/3`，LINK_2=LINK_3 常见需去重；detail 的 vod_pic 是相对路径要拼 PIC_LINK_1。
  - 播放链实测 CORS：m3u8 带/不带 Origin 都 `access-control-allow-origin: *`；KEY（hweu2.hulichuang.mobi 绝对）200 16B ACAO *；ts（相对 encrypt0000.ts）206 video/mp2t ACAO *；`#EXT-X-KEY` 绝对 URI + IV，ts 相对 → 直连 hls.js 可播。
- 合并做法（`影视/颜色/91西瓜.js` v1.0.1→v1.1.0，567 行，去 axios 改原生 https）：
  - API 池 `API_BUILTIN=['https://xmjk.kphm88.com','https://spiderscloudcn2.51111666.com']`，env `XIGUA_API`（可逗号分隔多个，排池前）追加，兼容 `PANDA_API`；`preferredBase` 首选记忆：`forward()`/`getInit()` 逐个试，失败 warn 并轮换到下一个，成功记住该 base（日志 `API 首选切换 →`）。
  - `buildTree(init)`：动态由 menu0ListMap(typeMid=1) 生成 class = `[{0:全部}, 3 大类, 24 叶子]`（共 28 项），filters 按大类 id 给 `{key:'sub',name:'子分类',value:[全部+sid|名称…]}`；init 失败回退内置 FALLBACK_GROUPS。
  - `mapVod`: vod_id=`${type_Mid}:${id}`；detail 解析 `mid:id` / `id_pd_tm_line` / 纯数字；playId = `${id}_pd_${tm}_${LINK 序号}`，detail 输出 vod_play_sources（线路1..N，按 LINK 前缀去重）+ 旧字段 vod_play_from/vod_play_url。
  - `play`：兼容旧 `xg:<URL>` 与任意 http m3u8/mp4 直链；否则 refetch detail + getInit 取 `LINK_line + vod_url`；**不返回 header**（按 #151/#154 教训，CORS 全开时直连避开宿主 proxy-play 30s 超时与相对分片解析），parse=0 直出。
  - 环境变量：XIGUA_API / XIGUA_HOST / XIGUA_UA / XIGUA_TIMEOUT / XIGUA_PAGE_SIZE / XIGUA_DEBUG / XIGUA_INIT_TTL，兼容 PANDA_API/PANDA_TIMEOUT/PANDA_DEBUG；日志 `[xg]` + OmniBox.log + stderr 双写。
- 验证（stub NODE_PATH=/tmp/dduotv/stub，/tmp/xgmerge/run.js）：home classes=28 list=30 filters=[1,2,3]；category 1 → pagecount 640 total 12787；6 p2 → 148 total 2959 首条 `1:51493`；filter sub `14|偷拍自拍`（categoryId=2）→ 20 条 total 11075 pagecount 554；search 巨乳 → 20 条 total 7862 pagecount 394 首条「服务好上司是秘书的本职工作-薇薇-巨乳后入剧情」；detail 1:52005 → 2 线路、pic eu7tu.shuma5588.com（PIC_LINK）、remarks 91传媒、年 2026；play `52005_pd_1_1` → parse 0 无 header → `https://18bb.sxyjspsc.com/video/m3u8/202602/10/7453f0a8b46e/playlist.m3u8`；旧 xg: 直链 & 非法 id 分支正常。
- 容灾验证（`XIGUA_API=http://127.0.0.1:9,https://8.8.8.8:9 XIGUA_TIMEOUT=4000`，run_fo.js）：getDataInit 先 warn ECONNREFUSED/timeout 4s → 自动到 xmjk 成功 → home 28 类 / detail / play 全通。m3u8 实测 200 21576B CT application/vnd.apple.mpegurl ACAO *；ts 206 video/mp2t ACAO *；key 200 16B ACAO *。
- 交付：91西瓜.js 更新 commit `88e3482fb570f7f9b9910af8ae8dc3db16d1d2b5` blob `515c7d3c9418d3d941b87591257a1262b5ee74d3` 24955B（回读 equal True）；随后 DELETE `影视/颜色/熊猫视频.js` commit `06677593af6bc1bfff28267b6a4f2fd091efd969`（GET 404）；git fetch 后 `git reset --mixed FETCH_HEAD` HEAD `0667759`（保留 `短剧/红果.js` 本地改动）。
- 工具：/tmp/xgmerge/{91西瓜.js,run.js,run_fo.js,out.json,fo.err,push_sync.py}。
- 教训：同源站群脚本先比对 `getDataInit`/`WEB_GET_ALL` 原文（hash/字节长度）即可判定是否重复；重复时保留一个文件，把两边 API 根做池化容灾最省事（`XIGUA_API` 逗号分隔 + PANDA_API 兼容）。

## #157 桃子影视 v1.0.6→v1.0.7：embed 网关 400/502 抖动 + CDN 相对分片不能带 header
- 用户反馈（m35526）「桃子视频加载不出来」。`影视/采集/桃子影视.js` v1.0.6 的 play 已能处理「embed 302→CDN」和「embed 200 直返 m3u8」两类，但实测 embed 网关 `/videov/embed/<128hex>.m3u8` 会**随机**返回 302 / 200 / 400("error" 6B) / 502(16B)，同一 hash 短时稳定，重拉 detail 会得到新 hash（前缀同后缀变），部分视频换 4 次新 hash 仍 502（该视频在官网同样播不了）。v1.0.6 遇到 400/502 直接走 sniff→parse:1 兜底，用户端表现为转圈/加载不出来。
- 另一个坑：v1.0.6 在 embed 分支返回的 `header` 会让 OmniBox 前端包 `/api/spider-source/proxy-play`（30s 超时）；而 **302 跳出的 CDN 清单（`play.ly166.com:65/videos/2026.../index.m3u8`）分片是相对路径 `/videos/.../index*.jpeg`**，被代理后 hls.js 会按代理 URL 解析相对分片 → 全 404。CDN 自身 `access-control-allow-origin: *`，直连即可。反之 **embed 200 直返清单没有 ACAO**（浏览器直连会被 CORS 拦），其分片是绝对地址（`hnts.ymuuy.com:65/hls/...`），必须带 header 走宿主代理。
- v1.0.7 改动（`影视/采集/桃子影视.js` 472→472 行，21758B）：
  - 新增 `resolveEmbedWithRetry(embedUrl, header, meta)`：最多 5 次，attempt 0/1 同 URL 重试（`resolveEmbedRedirect` 返回 200+`#EXTM3U` 时 `embedPlayable()` 判真）；attempt 2 先 `fetchHtml(SITE + "/video/" + meta.sid + ".html")` → `parseVideoData` 取同 `meta.i` 集的新 embed URL 换 hash 再试；attempt 3/4 继续；每次间隔 `400 + attempt*300` ms。5 次都失败才落 parse:1 兜底（带 header）。
  - 新增 `isEmbedHostUrl(u)`（`new URL(u).host === new URL(SITE).host`）。
  - play：① 非 embed 的直链 m3u8/mp4 → parse:0 **不带 header**；② embed 分支成功后：`isEmbedHostUrl` 为真（embed 200 清单）→ parse:0 **带 header**（宿主代理）；为假（302→CDN）→ parse:0 **不带 header**（直连 CORS）；③ sniff 命中 → parse:0 不带 header；④ 兜底 parse:1 带 header。
  - @version 1.0.7，@description 同步。
- 验证（stub `NODE_PATH=/tmp/tzstub`，/tmp/tz_test107.js、tz_test107b.js、tz_cdn_test.js、tz_reg107.js）：home 13 类/55 条；category 大陆剧 p1 pagecount 258 total 14177 list 55；search 修仙 pagecount 20 total 1100 list 55；detail 8 集/封面 v2.111378.xyz；play 混跑 CDN 5 条（`parse=0 header=no` → play.ly166.com:65）、EMB 4 条（`parse=0 header=yes` → www.taozi007.com/videov/embed/...）、FB 3 条（embed 连续 502 → parse=1 header=yes）；重试日志 `play embed 第N次失败 status=502`、`play 重拉详情换 embed <新哈希>`；stdout 0 字节。
- 交付：commit `98c7e04b7c001e6974f91309fd93ce8ce26ea4dc`、blob `4f6e78db17f0148d022f68ec73d6532cb4d4aa46`、21758B；Contents API 回读 equal True；`git fetch https://js.xiray.cc.cd/... && git reset --mixed FETCH_HEAD` → HEAD 98c7e04（保留 `短剧/红果.js` 本地改动；未跟踪的 `影视/颜色/18sht.js` 未动）。
- 教训：embed 网关类接口「同 URL 短时结果稳定」→ 先重试再换 hash（重拉详情页拿新 URL），⑤ 次仍失败即该视频在官网也坏；**判断 play 是否带 header 不能只看「是不是 m3u8」，要看清单分片是绝对还是相对**——相对分片必须直连（其 CDN 必带 CORS），绝对分片才可走代理。

## #158 蜜色视频 v1.0.1→v1.0.2：搜索标题残留 `<em>` 高亮标签
- 用户反馈 `影视/采集/蜜色视频.js` 标题异常：站点搜索接口会在 `vod_name` 中直接返回 `<em>...</em>` 命中高亮，且伴随 `&amp;` 等 HTML 实体，直接输出会带标签。
- 改动：新增 `plain(v)` 去所有 `<...>` 标签并循环解码 `&amp;/&lt;/&gt;/&quot;/&apos;/&nbsp;/&#x...;/&#...;`，`toVod()` 与 `detail()` 的 `vod_name` 改用 `plain()`；@version 1.0.2。commit `5ea5939` 推送并回读确认。
- 教训：任何搜索接口回显关键词的字段（标题/简介）都要先去标签+解实体，不能只处理列表页。

## #159 新增 瓜子影视 v1.0.0（gz360.tv 网页端 API，伪装 gz.app 跳转绕过）
- 用户要求「https://gz360.tv/ 为这个站点适配脚本」。gz360.tv 在海外 IP 下所有路径 301 → `https://gz.app/`（APP 下载落地页），改 UA / X-Forwarded-For / CF-Connecting-IP、web_fetch、r.jina.ai、allorigins、codetabs 全失效；站点为地域封锁的国内 Web 站。
- 绕过方法：GitHub code search 搜 `"gz360.tv"` 找到第三方客户端源码（`woleigedouer/CatPawOpen sources/瓜子.js`），直接拿到网页端 API `https://haiwaiapi.1fc8ab0.com/Pc`（备用 `https://api.1fc8ab0.com/Pc`），实测国内/海外均可直连、无需签名/token、无 Origin/Referer 也能 200。
- 四个 POST JSON 接口（要求 `code===200 && data` object）：
  - `/Search/GetCondition`：`column`（11 项，排除 0 全部与 75）、`area`、`year`、`sort`（0:d_id 综合 / 1:d_addtime 最新 / 3:d_score 高分）；筛选组 `{key,label,options:[{n,v}]}`。
  - `/Search/GetConditionList`：`{tid,class,area,year,sort,keywords,page,pageSize}` → `data.total/list`；`tid='0'` 为全部。
  - `/Resource/GetVodInfo`：`{vod_id}` → `data.vodInfo`（`pic`、`vod_use_content`、`videoTag[]` 等）+ `recommendVod[]`。
  - `/Resource/GetOnePlayList`：`{vod_id,page:1,pageSize:0}` → `data.urls[]`（`name`、`vurl_id`、`sort`、`resolution`、`isApp`、`url`），过滤 `isApp` 真值；`pageSize:0` 一次返回全部分集（如 141 你好星期六 556 集），playId 用 `gz360:<base64url(JSON{v,u,url})>`，play 先按 vurl_id 重拉 playlist 刷新直链、失败回退内嵌 URL。
- 坑：`GetVodInfo.vod.pic` 偶发被上游截断成 `https://img2.ms39pn.com/cdn-cgi/image/quality=80,height=319/`（无文件名）→ `safePic` 只认 `\.(jpe?g|png|webp|gif)(?:\?[^#]*)?$`，无效时 `fallbackPic()` 用 `GetConditionList(keywords=vod_name)` 按 vod_id/name 回退取完整 list.vod_pic。
- 播放域名 `wjm.eny7kg.com`（CDN77）在海外 IP 返回 403 `Error 403 Forbidden`（pop sanjoseUSCA），但 **ACAO 回显任意 Origin**（含 gz360.tv 与任意跨域）→ 属地域限制而非 CORS，play 不返回 header，直出 parse:0（避开宿主 proxy-play 30s 超时）。
- 文件 `/workspace/OmniBox-Spider/影视/采集/瓜子影视.js`（约 560 行，零依赖原生 https + gzip/deflate/br），env `GZ360_API`（逗号分隔排内置池前，含 preferredApi 记忆）/`GZ360_HOST`/`GZ360_TIMEOUT`/`GZ360_PAGE_SIZE`/`GZ360_UA`/`GZ360_DEBUG`/`GZ360_CACHE_TTL`；@version 1.0.0；commit `6aef16902c8b08280923f2e6e16821b61eff2b95` blob `0fceb6f72d35f5f658e41a72f04742485a9d462f` 20531B；回读 equal True。
- 验证（stub NODE_PATH=/tmp/dduotv/stub，/tmp/gz360/run.js）：HOME 10 类/10 filters/20 条；CAT tid=1+area=美国+sort=d_addtime → pc 524 total 10474；SEARCH 你好星期六 total 99 pc 5；DETAIL 141 556 集且封面回退到完整 .png；PLAY parse=0 无 header；`GZ360_API` 首个不可达时自动切内置 API 全通。
- 教训：站点前端域名被地域封锁时，可用 GitHub code search 搜站域名找到客户端源码里的真实 API 根；API 容灾池 + 无 header 直链输出是通用套路。

## #160 瓜子影视 v1.0.0→v1.0.1：「没有详情页」= 宿主 detail 入参是 videoId
- 用户反馈「没有详情页」。根因同 #119：宿主调用 `detail({ videoId })`、`category({ categoryId })`，而 v1.0.0 只解析 `p.vod_id || p.id` 和 `p.type_id || p.id || p.category_id` → 宿主真实点击时 raw 为空 → `detail` 返回 `{list:[]}`（前端无详情页）。本地自测曾只用自造的 `vod_id/type_id`，没用宿主真实参数名，漏掉了这个坑。
- 修法：`detail` 入参 `p.videoId || p.video_id || p.vod_id || p.vodId || p.id || p.ids`；`category` 入参 `p.categoryId || p.type_id || p.id || p.category_id`；`play` 入参补 `p.videoId || p.video_id || p.vod_id || p.vodId` 兜底；@version 1.0.1。
- 验证（/tmp/gz360/run_host.js，宿主真实参数名）：`detail({videoId:'141'})` → 你好星期六 556 集 + 完整封面；`category({categoryId:'1'})` → total 43510/20 条；`play({playId})` → parse=0 直链；`detail({videoId:'164219'})` → 1 条/1 集。
- 交付：commit `ed0675fe1c878eaaf87215b970fb7d8e20aaf40e` blob `98dbdaefbbe0794c7dfdb8f6b81666af70783399` 20747B；回读 equal True。
- 教训：新脚本回归测试**必须**用宿主真实入参名（`detail:{videoId}` / `category:{categoryId,page,filters}` / `play:{playId,flag}`），不能只测自己习惯的别名。

## #161 片库 v1.2.2→v1.2.3：安全验证页滑块脚本路径变更导致主页 0 条
- 用户日志：`[PIANKU-DEBUG] requestWithVerify status=200 isBlocked=false isVerify=true data=<title>安全验证</title>...`、`请求 https://pianku.pro/... status=200 len=6041`、`home/category 解析到 0 条数据`，且**没有**「滑块验证完成/失败」日志；沙箱出口 IP 直连 pianku.pro 被 Cloudflare 403 managed challenge（拿不到用户端验证页原文）。
- 根因：v1.2.2 `passSliderVerify` 脚本正则 `/src=["']([^"']*huadong_[^"']+\.js\?id=\d+)["']/i` 强制 `?id=\d+`，新版验证页脚本路径不再匹配 → 静默 `return false`，Step 2 的缓存条件 `if (!VERIFY_STORE.verifiedAt || res.status === 403)` 也可能跳过重验。
- 参考同家族算法（GitHub code search `huadong_` → `fish2018/pansou plugin/qiwei/qiwei.go`、`jak0099/dr js/规则简述/滑动预处理.js`）：脚本正则不要求 `?id=\d+`，`type=([a-f0-9]{32})`，`value` 经 `(charCode+1).toString()` 拼接再 md5，endpoint `[\w_]+_yanzheng_huadong.php`，请求头 `X-Requested-With: XMLHttpRequest`。
- 修法：扫描所有含 `huadong|yanzheng|verify|captcha` 的 `<script src>`（最多试 3 个）；宽松解析 `key/value/type/endpoint`（endpoint 缺省用 pansou 默认路径），保留 `?id=` 参数，带 `X-Requested-With: XMLHttpRequest` + `httpsAgent: INSECURE_HTTPS_AGENT` 提交；无候选脚本时打印内联脚本片段便于下次定位；Step 2 改为只要 `isVerifyPage(res.data)` 就清缓存并尝试重验；全程 `logInfo` 记录脚本候选/提交 URL/结果/重试状态；@version 1.2.3。
- 验证（/tmp/pianku/test_verify.js + /tmp/pianku/node_modules stub axios）：新版无 `?id=` 脚本 `/static/js/huadong_7f3a9c.js?v=20261223` 被识别，正确拼出 `...yanzheng_huadong.php?type=...&key=...&value=md5(stringtoHex(value))`、带 XHR 头、合并 set-cookie 并重试；`node --check` OK。
- 交付：commit `464b2d232c9eb1db9206953f6d984193d39e5543` blob `0d63505797fbdfc0a0e6b8df6c7d69f631cd914c` 55122B；回读 equal True。
- 教训：滑块验证失败必须留日志（脚本候选、参数解析、提交状态），否则「静默 return false」无法定位；不要仅凭旧版 URL 形态写死正则。

## #162 porn吃瓜网 v1.0.1→v1.0.2：pic.bnghgs.cn 封面 AES-128-CBC 加密导致主页/详情无封面
- 用户反馈「porn吃瓜网.js 主页和详情页没有封面」；API 字段 `cover` 实为 `https://pic.bnghgs.cn/...?auth_key=...`，HTTP 200 `binary/octet-stream`，但文件头不是 JPEG/PNG（首字节 `09 3d e3 b1` / `dd e2 8c 47`），同 51吃瓜/每日大赛/黑料网 加密图家族。
- 解密参数实测：`crypto.createDecipheriv('aes-128-cbc', Buffer.from('f5d965df75336270','latin1'), Buffer.from('97b60394abc2fbe1','latin1'))` + `setAutoPadding(false)` → `ffd8ffe0...` JPEG / `89504e47...` PNG，输出与密文等长（87040B / 222912B）。
- 修法：新增 `requestBinary`（3xx 跟随 ≤4、超时 `PCGW_COVER_TIMEOUT` 默认 10000、gzip/deflate/br 解压）、`sniffImageType`、`decryptCoverBytes`、`coverCache`、`resolveCovers(list, method)`（并发 `PCGW_COVER_CONCURRENCY` 默认 8，`PCGW_COVER=0` 可关）；home/category/search 调 `resolveCovers`，detail 的 `cover = await resolveCover(absUrl(d.cover))`；@version 1.0.2。
- 验证（/tmp/pcgw_test.js 真网）：HOME/CATEGORY(hot)/SEARCH(AI) 均 20/20 `data:image/jpeg;base64,...`，DETAIL 61803 封面 data URI + 10 集；`node --check` OK。
- 交付：commit `02689b073ec8f5a9b24eee3ac553e078acfa6289` blob `dd643e2737548684f93799deb8abd9df925af1ed` 21618B；回读 equal True。

## #163 porn吃瓜网 v1.0.2→v1.0.3：play 返回 header 触发宿主 proxy-play 导致视频加载不出来
- 用户反馈「封面有了，但视频加载不出来（之前是正常的），日志也不跑」。play() 原本返回 `header:{User-Agent,Referer,x-cdn-auth,x-cdn-app}`（来自 `/playback` 的 `data.cdn`），OmniBox 前端只在 header 非空时把 URL 包成 `/api/spider-source/proxy-play`（30s 硬超时，且只把 header 用在 m3u8 主请求，相对/绝对分片与 KEY 走不到），导致播放失败。
- 真网复核 `yd-pwem-hls.bustvg.cn` m3u8、`tp4.bnghgs.cn` enc.key 与 .ts 分片：不带任何自定义头均 200 `Access-Control-Allow-Origin: *`（`Access-Control-Allow-Headers: x-cdn-auth,x-cdn-app` 只是允许而非要求）→ 完全可直连 hls.js。
- 修法：play() 不再返回 `header`（含 catch 分支），补入口日志 `[play] 开始 playId=... flag=...` 便于定位是否进入 play；@version 1.0.3。
- 验证（/tmp/pcgw_play.js 真网）：61803|0、61803|1、53543|0 均返回 m3u8 直链 parse=0、header undefined；`node --check` OK。
- 交付：commit `91a4aff6e0fb7e9576b15e49e520ea5e4e14336f` blob `075dc4e1261b15ad4bca55601ee289a0f9d2cee1` 21628B；回读 equal True。
- 教训：play() 返回 header 前先验证 CDN 是否真的需要；只要 m3u8/KEY/TS 全 ACAO * 就不返回 header（同 #151/#154/#156），避免宿主代理超时。

## #164 海角网 v1.2.3：搜索页 HTML 是 Vue 模板，必须走 /Searchs/searchpagination/ 接口
- 用户反馈「海角网.js 搜索时没有命中关键词也有返回视频」。搜索页 `/search/{kw}/` 的 HTML 只是 Vue SSR 壳，`/archives/{id}/` 链接全来自「热门搜索」rank-card 等推荐位；旧 `search()` 直接 `parseList(html)` 会把这些无关视频当搜索结果返回。
- 前端 `search.js` 真实搜索接口：`GET /Searchs/searchpagination/?keyword={kw}&type=posts&page={N}&limit={20}` → `{"page":1,"total":134,"limit":20,"list":[{cid,title,imageUrl,thumbnails,url,created,category_name,...}]}`；`type=all` 时 `list` 为 `{posts,users,authors,tags}` 对象且 `total=-1`，故必须用 `type=posts`。无命中时 `list.posts=[]` 或 `list=[]`，`total=0`。
- 封面 `imageUrl` 多为 `.bnc`（AES-128-ECB + PKCS7，key `525202f9149e061d`；站点 `/static/web/js/bnc-decoder.js`），与站点 CSP `pic.gyezbp.cn` 的 AES-128-CBC（key `f5d965df75336270` / iv `97b60394abc2fbe1`）不同；`decryptCover` 增加 ECB 兜底即可内联出明文 JPEG。
- 坑：`fetchHtml()` 原本把 `<200B` 判为空响应并轮换域名；无命中关键词的搜索 JSON 只有约 120B，会误判失败 → 给 `fetchHtml(url, minLen)` 加可选阈值，搜索 API 传 `20`。
- 验证（stub HJW_HOST=https://hjsqn.com）：`zzzzqqq不存在999` → 0 条 pagecount 0 total 0；`海角` → 20 条 total 134 pagecount 7，封面全 data:image；home 13 类 20 条 20/20 封面；stdout 仅测试脚本输出。
- 交付：commit `00181ed8ba69685f6ccae081629cb566e737bd97` blob `27c27b22953385744907602d70ceacd51a27318b` 38169B；回读 equal True。

## #165 海角网 v1.2.4：DPlayer 地址带 &exp=&token= 导致 parse=1，前端不显示播放按钮
- 用户反馈「详情页的播放按键没了」。站点 DPlayer 地址是 `https://<host>/media/lsj/?f=xxx.m3u8&exp=...&token=...` 或 `/media/m3u8/?url=<encoded>`，旧 `play()` 用 `/\.(m3u8|mp4|ts)(\?|$)/i` 判断直链，`.m3u8` 后跟 `&` 或位于 query 内 → 不匹配 → 返回 `parse:1`（需外部解析器），前端隐藏播放按钮；同时返回 `header` 触发 proxy-play 30s 超时。
- 实测 m3u8（`/media/lsj/`）200 `application/vnd.apple.mpegurl`、`enc.key` 206、`*.ts` 206 全 `Access-Control-Allow-Origin: *`。
- 修法：`play()` 对任意 `http(s)` playId 直接返回 `parse:0, jx:0` 且不返回 `header`；数字 id 分支从 detail 取到的直链同样无 header；@version 1.2.4。
- 验证：detail 4656/3769 的 playId 均 parse=0、header undefined；按数字 id 调用 play 也 parse=0；`node --check` OK。
- 交付：commit `de8e78a3452f323e2ca139de3316f0072fcadadf` blob `aca7ce043a12a11302311de2bec5cd718a9d4e01` 38365B；回读 equal True。

## #166 海角网 v1.2.5：详情页「剧情列表」由 DPlayer 多流 + 上下篇相关帖构造

- 用户反馈「还没有剧情列表，修封面就修封面啊，不要动功能」；确认站点 `/archives/{id}/` 每篇只有 1 个 DPlayer、无原生分集/选集，v1.2.2→v1.2.4 detail 结构未变。
- 站点实际可用数据：DPlayer `data-config.video` 同时含 `url`（H.264 主线路）与 `h_265`（H.265 备用线路，实测 200 m3u8 6956B），另 `<div class="article-preview-container">` 给出「上一篇/下一篇」及标题（`.text-desc`）。
- 修法：`parseVideoEntries(html)` 遍历所有 `data-config`，每条 DPlayer 输出 `正片` / `正片（H.265）`（多 DPlayer 时 `第N集` / `第N集（H.265）`），去重 + 名称去 `$#`；`parseRelatedEntries(html,id)` 取上下篇构成 `相关推荐` 线路，playId 用数字 id（`play()` 数字分支自动取该帖首集）。`detail()` 输出 `vod_play_sources` 两条线路 + legacy `vod_play_from='海角网$$$相关推荐'`、`vod_play_url` 按 `#` 分集 / `$$$` 分线路双写；搜索/播放/封面逻辑保持 v1.2.4 不动。
- 验证 3769（2+2 条）、4656（1+2）、4725（1+1），相关帖 playId 解析 parse=0 header=no；home 13 类 20 条、search 无命中 0 条 / 命中 20 条 pagecount 7；`node --check` OK。推送 commit `232d98143632e77d91034c21dd5f12ebf566c98a` blob `1aa918739e353d86015cf2be58da01a9a2790422` 41114B，回读 equal True。

## #167 海角网整体回退至 v1.2.2 逻辑（版本号递增 v1.2.6）

- 用户连续反馈「修封面就修封面啊，不要动功能」「回退修复搜索的那个版本，现在还是没有选集列表」，明确选择「整体回退到 v1.2.2」。
- 做法：从 GitHub Contents API 取 commit `8dc351687`（v1.2.2，36572B）原文，仅 bump `@version 1.2.2→1.2.6` 并在 @description 前加「[回退至 1.2.2 逻辑]」以便宿主重新导入；其余字节完全等同 v1.2.2（恢复旧 HTML search、`play()` 带 header + parse 正则判断、detail 单集 正片）。
- 推送 commit `9a362e04bb42d54e5db744e12de417cbe1fb881b` blob `b5bb2dfff895820327cad1f8330e500e5a2c8a88` 36597B，回读 equal True；`node --check` OK；回归 home 13 类 20 条 / category 15 条 / detail 1 集 / play parse=1 header=yes。
- 教训：用户报「搜索不准/播放按钮没了」时，逐次功能修补可能累积成用户不认的改动；当用户要求「只修封面/不要动功能」时，应优先精确回退到指定基线版本再单点改动，不要顺带重写 search/play/detail。

## #168 海角网 v1.2.7：403/质询页被当成有效 HTML 导致详情无播放列表

- 用户反馈「详情页还是没有播放列表」。复现（默认域名池，不设 HJW_HOST）：www.hjw01.com / hjw01.com ECONNRESET → 轮换到 `haijiaowang.com` 返回 HTTP 403、1608B 的 JS 质询页（`<title>Loading</title>` + sha256 PoW + `document.cookie="hjv=..."`），旧 `fetchHtml` 只判断 `body.length >= 200` → 误当成功、markHostAlive 把该域置顶，detail 解析出 `vod_name:"Loading"`、`vod_play_sources:[]`、无 `vod_play_from/vod_play_url` → 前端详情页无播放列表。
- 修法（v1.2.7，仍保持 v1.2.2 逻辑不动其他）：新增 `isChallengePage(body)`（`<title>Loading</title>` / `_cf_chl` / `cf-browser-verification` / `challenge-platform` / Just a moment / Error code NNN / 请开启 JavaScript / 请允许 Cookie 后刷新）；`requestOnce` SDK 分支遇质询页改走直连，Node 分支校验 `statusCode` 非 2xx 抛错 + 质询页抛错；`fetchHtml(url, validate)` 增加可选校验器，条件改 `length>=200 && !isChallengePage && (validate?validate(body):true)`；`fetchDetail` 传 `(b)=>/<h1[\s>]/i.test(b)||b.includes('/archives/'+id)`。
- 验证（默认域名池，stub）：detail 3769 日志 `haijiaowang.com 失败: HTTP 403` → `切换到可用域名 https://hjsqn.com` → 成功 1 线路 1 集（from 海角网，vod_play_url 281 字符）；4656 1 线路；home 20 条 13 类、category 15 条、search 0 条（v1.2.2 旧 HTML 搜索行为，按用户要求保留）。
- 推送 commit `f9379371cf01731c79019457a5fc1f2f0342cb54` blob `cab89342c19269d14c693fc0c97de28277e6a295` 37843B，回读 equal True。
- 教训：`body.length >= 200` 不能当页面有效判据；站点被 CF/自建挑战挡住时常回 200/403 + 少量壳 HTML，必须同时看 status 与质询特征，否则会把「失败域名」置顶成 active，后续所有请求都解析成空。

## #169 海角网回退到 v1.2.2 原样内容（版本号 1.2.8）

- 用户日志：恢复缓存池 8 个 当前=www.hjw01.com；home 34 条（有封面 33）；detail 200644 成功「…线路 1」；play playId=`https://hls.wobiuy.cn/videos5/...m3u8?auth_key=...`（日志被 slice(0,110) 截断）；category hjll 29 条 / hjcg 30 条。随后用户说「回退 1.2.2」。
- 处理：用 commit `8dc351687` 的 v1.2.2 原文覆盖 `影视/颜色/海角网.js`，仅 `@version 1.2.2→1.2.8` + 描述加「[回退至 1.2.2]」便于宿主重新导入；撤销 1.2.7 的质询页过滤（isChallengePage / validate / status 校验）与 1.2.6 的版本说明。
- 推送 commit `58e1372d3279753401e902b234d6c20a1dff0e97` blob `038655caf525dc6901f2f2a10a30ce7ffd0911e5` 36590B，回读 equal True；`node --check` OK。
- 备注：此时 play() 回到 v1.2.2 的「m3u8 正则匹配即 parse=0 但带 header」逻辑，用户侧「有列表但视频加载不出来」待下一步处理（疑似 header 触发宿主 proxy-play 超时）。

## #170 毒舌03 v1.1.1 封面不显示（图床 vres.jzxjlj.com DNS 失效 → 图床自动发现 + data:image 内联）

- 站点 `https://www.dushe03.com/`（模板品牌改叫可可影视 KKYS，但 HTML 结构仍是 `.module-item` / `.detail-box-side` / `.search-result-item`）。卡片与详情真实封面为 `data-original="/vod1/vod/cover/..."`，`src` 为 `vf.jzxjlj.com` 占位图。
- 根因：脚本 `absUrl` 把 `/vod1/` 拼到 `STATIC_HOST=https://vres.jzxjlj.com`，而 `vres.jzxjlj.com` CNAME `vres.jzxjlj.com.eo.dnse3.com` 返回 **NXDOMAIN**（alidns / doh.pub 均 Status=3），图片全部加载失败；主站 `www.dushe03.com/vod1/...` 直取 403；`www.kekys.com/vod1/...` 302 到 `dl.kkys27.com/vod1/...` 404。
- 站点真实懒加载逻辑在前端模块 `https://vf.jzxjlj.com/vod_pc_static_dsdy/js/LazyImageLoader.min.js` → 引用 `./resourceDomainChecker.js`（`new DomainChecker({ domains:[...], heartbeatPath:"/vod1/heartbeat.check" }).start()`）。当前可用图床为 `https://103.39.111.180:51050`（`/vod1/...jpg` 200 image/jpeg，`Access-Control-Allow-Origin: *`，自签 IP 证书需 `rejectUnauthorized:false`）。
- 修法（只动封面，不动功能）：`getPicHosts()`（env `DUSHE03_STATIC_HOST`/`DUSHE03_PIC_HOSTS` 优先 + `discoverPicHosts()` 从 `resourceDomainChecker.js` 正则提取域名池 + 内置 `103.39.111.180:51050`/`vres.jzxjlj.com`），按失败/成功动态调分；`fetchImageBuffer`（原生 https/http，`rejectUnauthorized:false`，支持重定向）+ `sniffPicMime` + `resolveCoverDataUrl`（并发 8，内存 + SDK 缓存 86400s），`home`/`category`/`detail`/`search` 输出前把封面内联为 `data:image/...;base64,...`（避免 IP 自签证书在浏览器端报错）。
- 实测：home 24/24 data 封面（首次含拉取 ~2.5s，均张 24KB base64），category 18/18（pagecount 2），detail picData=true，search「功夫」18/18 data 封面。`node --check` OK。
- 推送 commit `0c49e185de08c6b2999e9e64da7480be83362dab` blob `44f801f7f12c7bd8968d75dd36252448aabc592f` 42113B，回读 equal True。测试目录 `/tmp/ds03test`。

## #171 毒舌03 v1.1.2「大陆专用」移到首位

- 站点线路共 17 条（`.source-list-box-main .source-item .source-item-label` 与 `.episode-list-box-main .episode-list` 按顺序一一对应，非首线路带 `style="display: none;"`）。默认首条是 `4K`，其 `/play/` 页 `playSource.src: ""`（空源）。
- 用户只要求把「大陆专用」移到最前。仅改 `parseDetailSources` 末尾稳定排序（`大陆专用` rank 0、含大陆专用 rank 1、其余 rank 2）+ bump 1.1.1→1.1.2，**不动 play() / extractPlaySource**（大陆专用当前靠用户端 sniff 播放正常，避免改播放路径破坏唯一可用线路）。
- 顺带发现（未改）：`extractPlaySource` 正则 `['"]src['"]` 强制引号，而页面 `playSource` 是未加引号的 `src: "..."`，导致解析为空 `url:""`、fallback 到 `sniffVideo`/`parse:1` 嗅探；其它 16 条线路 m3u8 本身均可 200 且 `Access-Control-Allow-Origin: *`。如后续用户要求修其它线路播放，可放宽为 `['"]?(?:src|url)['"]?`。
- 推送 commit 见 Contents API，回读 equal True。

## #172 毒舌03 v1.1.3 过滤 4K 线路

- 用户：「4K线路是APP专用线路，不能用就取消这个线路」。标签名固定为 `4K`（另有 `秒播` 不是 4K）。
- `parseDetailSources` 内 `srcName === "4K"` 直接跳过；大陆专用仍排第一。验证 275403（16 条）与 435488（28 条）均无 4K 且首位为大陆专用。推送回读 equal True。

## #173 毒舌03 v1.1.4 自动优选线路（多线路合并为 1 条自动优选 + 1 条大陆专用，play 时并发竞速跳最快可用 m3u8）
- 背景：用户先反馈「大陆专用正常并置顶」「4K 是 APP 专用线路删掉」，随后说「线路太多了，有什么办法自动检测最优线路并跳转吗」。站点详情页有 16~28 条线路（4K、大陆专用、SLL、FF、蓝光1、HN 等）。
- 关键修复（顺带解决此前很多线路「只有大陆专用能播」的根因）：
  - 播放页内嵌 `const playSource = {\n src: "https://...", \n type: "application/x-mpegURL",\n };` 的 key **不带引号**！旧正则 `/['"]src['"]\s*:/` 强制引号导致 `play()` 解析 `src` 永远为空、只能走 `trySniffVideo` 嗅探播放页（大陆专用靠嗅探成功，其它线路嗅探超时/失败）。改为 `/['"]?(?:src|url)['"]?\s*:\s*['"]([^'"]+)['"]/i`。
- 方案与结构：
  - `detail` 把 16~28 条线路收成 2 条：`自动优选`（首条，episodes 按原集序，`playId` 编码为 `auto|<detailUrl>|<epIndex>|<fallbackPlayUrl>`）+ `大陆专用`（备选，来自 `DUSHE03_AUTO_KEEP_LINES`，默认 1）。`DUSHE03_AUTO_LINE=0` 可退回全部原始线路。若原始线路 ≤1 条则原样返回。
  - `play()` 遇到 `auto|`：取详情 HTML（内存 20min 缓存）→ `parseDetailSources` 取每线路第 `epIndex` 集 → 候选排序为「记忆最快线路（默认大陆专用）→ 大陆专用 → 其它非4K」→ Promise 并发竞速（记忆线路 0ms 起跑，其余延迟 300ms 起跑，避免同速乱跳；总超时 12s）。每个候选先请求 `/play/` 页拿 `src`，再验证 m3u8（跟 302 得最终 URL、检查 `#EXTM3U`、子 m3u8 只读前 16KB 验证）——谁先通过谁赢，记 `detailBestLineMem` 供后续集优先。
  - CORS：实测各线路 master/sub/ts/AES key 均 `Access-Control-Allow-Origin: *`，因此 `play` 返回 `parse:0` + 最终 m3u8 URL + `header:{}`（避免 header 触发宿主 proxy-play 30s 超时）；仅当 m3u8 的 ACAO 为具体域名非 `*` 时才回传 Referer/UA。
- 实测：275403 返回 `自动优选(1)|大陆专用(1)`，ep0 竞速命中「蓝光1」耗时 1.36s（原 302 链已解为 `https://v.fengbao15.com/.../index.m3u8`）；435488（28 线路）返回 `自动优选(2)|大陆专用(2)`，ep0 命中「HN线路-1」耗时 0.83s；大陆专用备选返回最终 `svip20.dibgrt.com` m3u8 200 `ACAO:*`（子/片/无 key 也均 `ACAO:*`）。
- 提交：commit `cb7c597f1c391ed74978945e67f8e2274e25b627`，blob `de47571d9364917cb5857cd5a881fb48298fe21c`，49976B，Contents API 回读 equal True。

## #174 【通用规则·用户明确要求】多线路站点默认套用「自动优选线路」模式（源自毒舌03 v1.1.4）
- 用户原话（m38558）：「这个优选线路的方法很好，很快，后面如果有遇到新提交的网站也有很多线路的情况也使用这个方法优选线路」。
- 触发条件：新写的站点脚本、或改编现有脚本时，同一详情页线路很多（十几到几十条）且各线路覆盖同一批剧集/集序一致（如有某条线路是用户实测最稳的，也一并保留为备选）。
- 默认实现清单（参考 `影视/采集/毒舌03.js` v1.1.4 `buildAutoLineSources` / `pickBestAutoLine` / `verifyM3u8Playable`，完整代码细节见 #173）：
  1. 过滤明显不可用线路（如 `src` 为空的 APP 专用 4K 线）；`detail` 返回的 `vod_play_sources` 精简为首条 `自动优选` + 1~2 条优质/用户认可的备选（如 `大陆专用`）。兼容双写 `vod_play_from` / `vod_play_url` 时与精简后的 sources 保持一致。
  2. `自动优选` 每集 `playId = 'auto|<detailUrl>|<epIndex>|<fallbackPlayUrl>'`（fallback 取首选可用线路该集原 playUrl）。
  3. `play()` 识别 `auto|` 前缀：拉详情（带缓存）→ 取各线路第 `epIndex` 集 → 并发竞速：先 `resolvePlayPage` 拿真实 m3u8，再验证 m3u8（跟 302 取 `res.url` 最终地址、校验 `#EXTM3U`、有子 playlist 时再读子列表前 ~16KB 校验）→ 最先验证通过者胜出。
  4. 排序与防抖：记忆最快线路（`detailBestLineMem` 30min）优先且 0ms 起跑，其它候选延迟 ~300ms 起跑，总窗口 ~12s；超时用 `fallbackPlayUrl` 走普通 play 兜底。
  5. 播放返回：`playId` 直连/解得 m3u8 时先探测 CORS，ACAO 为 `*` 或缺省返回 `parse:0` + 最终 m3u8 + `header:{}`（不触发宿主 proxy-play 30s 超时），ACAO 为特定域名时才带 Referer/UA。
  6. 环境开关：`<PREFIX>_AUTO_LINE`（默认 1，`0` 恢复全部原始线路）、`<PREFIX>_AUTO_KEEP_LINES`（默认 1）。

## #175 搜剧AI v1.1.0 修复「获取不到数据」+ 接入自动优选线路
- 背景：用户报「搜剧AI.js 获取不到数据了，先修复然后再优选线路」。沙箱用原生 Node https 测 v1.0.1 全部 200 正常（home 30、各分类 20/100、搜索 20、detail 27 线路），问题出在宿主侧：
  1. v1.0.1 `apiGet` **只走 `OmniBox.request`**：宿主对自定义签名头 `x-ai-movie-*` 的透传/URL query 编码规范化不保证，丢任一头或改动 query 就 401（服务端实测 unsigned 返回 `401 {"error":"Missing request signature"}`），脚本直接返回空列表。教训同 #384。
  2. 域名硬编码 `www.bpzhe.com` 单一入口（站点实际有 `bpzhe.com`（bootstrap `canonical_host`）、永久域名 `souju.ai` / `www.souju.ai`、`souju29.com` / `www.souju29.com` 同后端多域）。
  3. `x-ai-movie-build-version` 硬编码过期值 `20261129T152149Z-...`；线上 chunk 已更新为 `lc="aimovie-v2026.12.23.2-stability-tv-0dbfbae63cd0-web"`（`sc="1.0.0"`、`cc="2026-07-05.library-v2.playback-v1"`、`ic="movie-search-frontend"`，SIGN_KEY `Io` 未变）。
- v1.1.0 改动：
  - 请求层：原生 `https/http`（`rejectUnauthorized:false`、跟 3xx ≤5、gzip/deflate/br 解压）优先 + `OmniBox.request` 兜底（兼容 `body`/`data`、手动跟随 3xx）；域名池 `SOUJIAI_HOSTS`/`SOUJIAI_HOST`/`SITE_API` + 内置 5 域，成功记忆 `preferredBase`，非 200/异常自动换域并双通道重试，401/403 触发 `refreshCreds(true)` 从线上首页 `movie-card-runtime-*.js` 正则刷新 `SIGN_KEY/BUILD_VERSION/PROTOCOL_VERSION/CLIENT_*`（缓存 30min）再重试一轮。
  - 线路：默认启用「自动优选」（`SOUJIAI_AUTO_LINE=0` 关闭，`SOUJIAI_KEEP_LINES` 默认 2 条备选）。每条自动优选分集 `playId` 为 base64 `{a:1,t:token,v:vid}`；`play` 只需 1 次 `/v1/playback/resolve/{token}` 即拿到全部候选 m3u8，直接对 URL 做 `raceBestLine`（并发上限 `SOUJIAI_RACE_CONCURRENCY`=10、总窗口 `SOUJIAI_RACE_TIMEOUT`=10s）：跟 302 验 `#EXTM3U`，master 再验首个子列表 `#EXTINF` 并直接返回子列表 URL；带 `Origin` 检查 ACAO，为 `*` 时 `header:{}` 直连免代理。`bestLineMem` 30min 记忆最快线路排最前。保留等级锁相邻集回退与 `parse:1` 嗅探兜底。
- 实测：正常与模拟 `OmniBox.request` 全 401 下 home 30 / 分类带筛选 p2 20 / 搜索 20 / 详情 `自动优选(206)|新浪资源(206)|红牛资源(206)`；自动优选第1集 342ms 命中红牛资源（旧版 4.8s）、第2集 315ms 同线路（记忆生效）；`AUTO_LINE=0` 回 27 线；坏域名注入自动切换成功；强制刷新凭证得新版 build 并请求 200。
- 提交：见本次 Contents API 推送（回读 equal True）。

## #176 搜剧AI v1.1.1 排查「方法执行成功但页面空白」：优先非 CloudFront 镜像 + 全失败上抛诊断异常
- 用户贴宿主日志：home 6.1s「执行成功」、category recommend/updates/movie/series（宿主传 `categoryId`）0.9~2.1s 全「执行成功」，但确认「页面还是空白/没卡片」，且日志里看不到脚本 `[搜剧AI]` 的 OmniBox.log 行。属于 lessons #112 的「catch 后 return {list:[]} → 宿主假报执行成功 0 条」。
- 分析：`category movie` 仅 0.92s 就失败返回，符合「原生 https 在宿主沙箱不可用时秒抛（1ms）+ 宿主 `OmniBox.request` 快速失败（~几十 ms，如域名 NXDOMAIN / CloudFront 拦截 / 401）」在 4 个域名间快速空转一轮+二轮的特征。另：bpzhe.com 全在 CloudFront（CNAME `qwq.cloudfront.182682.xyz`）后面，易被大陆网络 RST 或 CloudFront TLS 指纹风控；而主站永久域名 **`souju.ai` / `www.souju.ai` 走非 CloudFront 直连 CDN**（CNAME `pool-souju-a1207-c.movie09.com`，A `23.225.159.156`/`23.224.110.252`），实测 `/v1/browse/catalog`、`/v1/catalog/{id}`、`/v1/playback/resolve/{token}` 全 200。
- v1.1.1 改动：
  1. `DEFAULT_HOSTS` 把 `https://souju.ai`、`https://www.souju.ai` 放最前（`bpzhe.com` / `www.bpzhe.com` / `souju29.com` 随后），`REQ_TIMEOUT` 默认降为 8000ms。
  2. `apiGet` 收集各域名各通道失败明细 `errs`（如 `native@souju.ai:timeout...`、`sdk@souju.ai:HTTP401(...)`）；只有出现 401/403/408/429/5xx 才做第二轮（先 `refreshCreds`）；纯网络连接错误直接快速失败。**业务 4xx（400/404/422 等非鉴权错误）且无服务器类错误时返回 null（不抛 fatal），避免单个坏 token 让 detail 报错**。真正全通道网络/鉴权失败时抛 `__fatal` Error，消息里直接带 `errs.slice(0,10).join(" | ")`（截 680 字符）。
  3. `getBootstrap` 失败也负缓存 60s，消除 `home` 里 5 次串行 `buildFilters` 对失效 bootstrap 的重复失败放大（此前 home 6.1s 的来源）。
  4. home/category/search/detail 不再吞网络异常（未包 try/catch 或原样上抛），让宿主日志直接显示 `方法 xxx 执行异常: 搜剧AI 接口请求失败(...)：<各通道具体原因>`。
- 测试：真网正常（home 30、cat 20、detail 自动优选|西瓜资源|红牛资源、play 红牛资源 hn.bfvvs.com）；模拟原生 socket 禁用 + SDK 全 401 → home/category 均上抛 `__fatal=true` 且消息含每个域名 native/sdk 的失败原因；`node --check` 通过。

## #177 搜剧AI v1.1.2 真相：该站封禁境外 IP（只允许中国大陆直连 IP）
- 用户 v1.1.1 日志给出决定性证据：所有域名 `native` 与 `sdk` 都返回 403——`souju.ai` 正文为 `Access is unavailable from your region.`，`bpzhe.com`/`www.bpzhe.com` 正文为 CloudFront 403 页（`The Amazon CloudFront distribution is configured to block access from your country.`）。切回国内 IP 后用户反馈「正常了，国外IP封禁了」。
- 教训：**`souju.ai` / `bpzhe.com` 允许中国大陆 IP、封禁境外 IP**（不是封大陆）。沙箱测试能 200 是因为本沙箱公网出口是广东深圳电信（14.153.x.x，China Telecom AS4134），**不要被响应头 `x-amz-cf-pop: FRA60` 误导**（那只是 CloudFront 把请求路由到法兰克福节点，viewer 国家仍按源 IP 判定为 CN）。之前推测「用户在大陆被 CloudFront 封」方向反了。
- 公共 CORS 代理（allorigins / corsfix / isomorphic-git / corsproxy.io 等）在境外 → 全部同样拿到 403 地区封禁，不能作为这种「仅限中国大陆 IP」站点的兜底通道（与 lessons #112 针对非大陆限制的 Reader 通道正好相反）。
- 排查方法论有效：「方法执行成功但页面空白」时上抛 `__fatal`（把各通道 HTTP 状态码和 body 片段放进异常文本）一次就把隐藏的真因逼到了宿主 `[系统]` 日志里。
- v1.1.2 在检测到地区封禁 403 时，把 `fatal` 消息前缀写成醒目的 `【该站封禁境外 IP，请将 souju.ai / bpzhe.com 设为直连（不走国外代理/翻墙节点）】`，并把明细缩写为 `地区封禁(403)`，避免一长串 HTML 淹没提示。

## #178 网飞猫.js v1.2.0 套用「自动优选线路」模板（第二个落地源，多线路源通用模板已成熟）
- 用户 m38735「网飞猫.js 也需要优选线路」。`影视/解析/网飞猫.js` 是零依赖原生 `httpRequestRaw` 架构（`fetchHtml` 带 cdndefend 850 cookie 解算，`resolvePlayPage` 返回 `{media}`，`encodePlayMeta` 用 `playId` 以 `|||` 拼 base64 JSON meta）。线路与毒舌03 同源：19 条（含 APP 专用 `4K` src 为空 → 原 parse=1 失败，以及实测极快的 `蓝光1`（`v.fengbao15.com` 174ms）与 `HN线路`（`hn.bfvvs.com` 195ms）、较慢的 `大陆专用`（`svip17.dibgrt.com` 2.7~4s））。
- v1.2.0 实现要点（可复用于其它同源 maccms/ncat 多线路站）：
  - `compactAutoSources(videoId, detailPath, playSources)` 在 `buildSourcesForHost` 后压缩为 `自动优选 + 大陆专用`（保留 `_rawUrl` 为兜底 play 页地址保证 `vod_play_url` 兼容），auto 集 `meta={a:1,sid,p:detailPath,ei,e,f:fb.playId}`；`WFM_AUTO_LINE=0` 完全关闭。
  - `play` 在 `splitPlayId` 后先判 `meta.a`：`pickAutoBestLine(meta)` 从缓存的 `fetchHtml(detailPath)` 重解析 `parseDetailSources` 并过滤 `4K`，按 `bestLineMem`（30min 记忆最快线路名）排序（首选 0ms 起跑、其余 250ms 起跑），并发上限 12 跑 `resolvePlayPage` + `checkM3u8Url`（GET m3u8 确认 200 且含 `#EXTM3U`，取跟完 302 的 `finalUrl` 与响应 `ACAO`，`playMediaMem` 缓存解析结果 5min）。
  - 胜出 m3u8 的 `acao === '*'` 时返回 `header: {}` 直连（`秒播`/`蓝光1`/`HN`/`大陆专用` 等实测 m3u8/ts 均 `ACAO:*`），同时把普通直链分支也加了 m3u8 验证后无 header 直连。
  - 超时（`WFM_RACE_TIMEOUT` 默认 12000ms，已用 `=1` 验证）或异常自动回退 `meta.f` 再走原 `play` 三段式兜底。
- 实测：352550「新聊斋」`自动优选(28)|大陆专用(28)`，auto ep0 522ms 命中 `蓝光1`（ep1 143ms），大陆专用备选与超时回退均 parse 0 有效 m3u8，`WFM_AUTO_LINE=0` 恢复 19 线。推送 commit `e09c7232b38fdc031ec80cf1a353e4eb07ac3ee2`，回读 equal True。


## #179 奈飞工厂.js v1.1.0 套用自动优选线路（按集号对齐 + 跳过解析器 token 线）
- 用户 m38786「奈飞工厂.js 也需要」。目标 `影视/采集/奈飞工厂.js`（dsn2 主题，`axios`+`cheerio`，主站 `https://www.netflixgc.com`，`requestSite` 抓页面，播放页 `player_aaaa` encrypt=2 base64 + decodeURIComponent，部分线路 `蓝光-1` 是 NBY token → `mplayer.nfgc.net/?url=` 解析器 `parse:1`，其余 `蓝光-5`/`蓝光-4`/`1080P-2`/`1080P-3`/`1080P-4` 等 `decodePlayerUrl` 直接给 m3u8）。
- 关键坑：**不同线路集数不一致**（如《亲爱的X》`蓝光-1(12)|蓝光-3(10)|蓝光-5(12)|...`），自动优选切线**不能按数组下标 `ei`**，必须按集号 `meta.n`（从 `fid=vid#lineSid#nid` 解析）对齐，没有该集号的线路跳过，不能跨集乱播。
- 实现（v1.1.0，`NFGC_AUTO_LINE=0` 关闭）：`compactAutoSources` 精简为 `自动优选 + 备选`（备选优先名 `大陆专用/1080P-2/蓝光-5/蓝光-4/1080P-4`，避开 NBY `蓝光-1`）；auto playId 用兜底路径作 `|||` 前缀（`buildLegacyPlayFields` split `|||` 仍得可播 `/vodplay/` 路径）+ `meta={a:1,sid,ei,n,e,f}`；`play` 开头拦 `meta.a` → `pickNfgcBestLine`（`parseDetailPage` 重取详情、`findEpisodeOnLine` 按 `n` 对齐、`resolveDirectCandidate` 只竞速 `isMediaUrl` 直链并 `probeM3u8` 原生跟 302 验 `#EXTM3U`、非直链 token 线直接跳过；记忆最快线路 30min）→ 命中后调一次原 `play({playId:win.playId})` 补齐 `danmaku`/播放历史再覆盖已验证的 `url/header`（ACAO `*` 时 `header={}` 直连）。普通直链分支也改为探到 ACAO `*` 就去 header。
- 实测：80469《亲爱的X》7 线 → `自动优选(12)|1080P-2(12)`；auto ep0 2676ms、ep11(第12集，自动跳过仅 10 集的蓝光-3) 1132ms 均命中 `蓝光-5` parse 0 无 header；`NFGC_RACE_TIMEOUT=1` 回退备选 1080P-2 直链；`NFGC_AUTO_LINE=0` 恢复 7 线。commit `ddcf60c2699f57995d3f88a0133894772ac813a8`，回读 equal True。


## #180 洛雪.js v2.4.0 恢复并从 v2.3.5 加入自动优选线路
- 用户 m38815「洛雪.js 也需要」。**洛雪.js 已于 commit `0d9d9e80e`（2026-12-14）从远端删除**（原路径 `影视/影视库/洛雪.js`），本地备份 `/tmp/洛雪.backup.2.3.5.js` 与远端删除前 blob 字节一致（121069B）；原版存 `/tmp/luoxue_remote_last.js` 供回滚。
- 洛雪是**平台代理聚合源**（站点 `https://tv.lxyy.club`，qilin/mj/jl/360zy/dytt/ik/md/fy 等源），详情来自 `/proxy-detail`（带 `playback_grant` 的一次性鉴权参数 `meta.n` 与 `meta.u` 播放地址），线路分两类：官方解析线（`buildOfficialSources`：洛雪4K/蓝光/789/麒麟 × qq/bilibili/qiyi/mgtv 等组，`parseOfficial` → `OFFICIAL_ROUTES` 走 json-player.php + json-parse.php 解析出 mpd/m3u8）与采集直链线（`buildProxySources`）。原 `play()` 官方线优先 DASH（`.mpd`，带 HLS 备选 `urls[1]`）、`ruyijx.com` 为一次性 token（预检即失效，不能 probe）。
- 自动优选设计（v2.4.0）：`compactAutoSources` 精简为 `自动优选 + 1 备选`（单线保持原样；参考集取集数最多的线 `refLine`）；auto `playId` = `encodePxMeta({u,p,s,i,t,a:1,ei,n:集号,e:集名,fb:兜底meta对象})`（注意此 `n` 是**数字集号**，兜底 meta `fb` 里完整保留原 `n` grant 和 `r` routeId）；`play` 开头 `if (meta && meta.a)` → `pickLxBestLine` 重取 `proxyDetailWithGrant` 重建所有线路，按**集号** `epNumFromName` 对齐（如 206 集线 vs 194 集 `fy-sh4k` 线不跨集错位），候选优先级：记忆最快线 → 蓝光 → 789 → 麒麟 → 洛雪4K → 其它，并发 4（`LXYY_RACE_CONCURRENCY`）竞速，`resolveAutoCandidate` 只把 **HLS（非 .mpd）且 `expandMasterM3u8` `verified:true`** 的直接胜出（候选超时 11s、总超时 `LXYY_RACE_TIMEOUT` 默认 15s）；无 verified 时退而用 unverified/一次性 URL 候选，再不行回退 `play({playId: encodePxMeta(meta.fb)})` 走原版完整 `play()`（保留 DASH+备选 urls、弹幕等）。
- 实测：`cs|qilin|325` 6 线 → `自动优选(206)|蓝光·bilibili(206)`，自动优选 2894ms 命中 `蓝光·bilibili` HLS（`parse:0`）；`cs|qilin|78976` 5 线 → 2 线（1864ms 命中 `蓝光·qq`）；`cs|jl|629690275421224965` 2 线 `jlm3u8/jlplayer` → `自动优选(32)|jlm3u8(32)`，第2集 996ms 命中 `jlm3u8` 直链 m3u8；单线 `cs|qilin|19840` 不变；`LXYY_RACE_TIMEOUT=1` 正确回退原 `play` 链路出 `parse:0`。
- 已 PUT 新建（无 sha）到原路径 `影视/影视库/洛雪.js`，commit `feafbe8b138fc6bec0b24ff9eb33e3189dd37c39`，131823B，Contents API 回读 equal True，本地 `git reset --mixed` 到 `feafbe8` 保留其他未提交 mode 改动。


## #181 ikanbot / 阿福影视 / 可可影视 三源加入自动优选线路（v1.1.0）
- 用户 m38888「ikanbot.js 和阿福影视.js还有可可影视.js也需要」。文件：`影视/解析/ikanbot.js`、`影视/解析/阿福影视.js`、`影视/采集/可可影视.js`。
- 共性设计（三源同版 v1.1.0）：默认精简详情线路为「自动优选 + 备选」（`KEEP_BACKUP=0` 只留自动优选，`<源>_AUTO_LINE=0` 动态读 env 恢复全部原始线路）；auto 条目内嵌备选原 `playId` 作 `fb`，`play` 竞速超时（默认 9~10s）/异常/无可用直链时回退 `play(fb)` 走原链路；m3u8 验证均用**不带站点 Referer** 的原生 GET 跟 302 校验 200 + `#EXTM3U` 并读取 `acao` → 命中时若 ACAO 非空（`*`）返回 `header:{}` 直连，避开宿主 proxy-play。同时把原脚本详情 `vod_play_from`/`vod_play_url` 用精简后的 `playSources` 重算（兼容按 `|||` 或旧字段读取的前端）。
- 各自要点：
  - ikanbot：`playId` 用 `ika:` + base64(`{v,n,ei,f}`)，`play` 内拦截后**实时重取 `fetchLineSources(videoId)`**（getResN 不缓存，m3u8 域名常死链更换快）按集号 `n`（`第1集`/`第01集` 正则提数字）跨线对齐（集数不齐如 13 vs 24 时跳缺集线，`fb` 找不到同集线则退回该集自身 `ep` 不能退到第1集）；`probeIkaM3u8` 验 m3u8。
  - 阿福影视：抽出 `parseAfuLines(html,id)`/`compactAfuLines`/`resolveAfuCandidateUrl`（抓 `/yun/id-line-ep.html` 用 `extractPlayerData` 取 `player_data.url`），`playId` 用 `afu|id|n|encodeURIComponent(fbPlayId)`；顺带把头部 fallback `console.log` 改为 `process.stderr.write`。
  - 可可影视：`compactKkysSources` 在 `detail` 里 `buildSourcesForHost` 之后压缩，auto `playId` 用 `fb.raw + '|||' + encodePlayMeta({...fbMeta,a:1,ei,n,refCount,fb:fb.playId})`（保留 `_rawUrl/_fid`）；`play` 在 `splitPlayId` 后拦 `meta.a` → `playKkysAuto`：并行发起 `fetchDanmaku`（`DANMAKU_WAIT_MS` 超时保护），用脚本自带 `fetchHtml`（走 cdndefend 挑战/cookie 逻辑）重取详情，`resolvePlayPage` 只竞速有 `playSource.src` m3u8 的线路（`4K` APP 专属无 src 自动跳过），按 `eps.length===refCount` 优先按下标否则集号/名称对齐；命中后 `pushPlayHistory` 并 `header` 在 ACAO `*` 时给 `{}`。
- 实测：ikanbot 793963 4 线（其中 2 条 oag7h/myqqdd ENOTFOUND 死链）→ `自动优选(24)|线路1(13)`，ep3 1735ms 命中 `线路3`；718548 两线全死时 2.1s 快速回退原直链。阿福 441544 7 线 → `自动优选|线路1`（死链线路2被跳过），ep1 516ms / ep6 287ms 命中 `线路3`；`AFUYS_RACE_TIMEOUT=1` 正确回退。可可 431957 18 线 → `自动优选(1)|大陆专用(1)`，254ms 命中 `蓝光1`；160 集短剧第 6 集正确对齐命中 `秒播`；`*=0` 恢复 4/7/18 线。commit：ikanbot 707b826334544df2e600e867030afab1dc978c92、阿福 3af3486e038f0b99688942b073b05c23505c1de3、可可 019fd0699cb720f650852537a03441b06d5af760，回读 equal 全 True。


## #182 八个自动优选脚本统一支持全局环境变量 AUTO_LINE
- 用户 m38966「我希望刚刚改过线路的这几个脚本都能用同一个AUTO_LINE=0 环境变量，方便批量管理」。
- 共 8 个脚本：`影视/采集/毒舌03.js`(DUSHE03_AUTO_LINE)、`影视/解析/网飞猫.js`(WFM_AUTO_LINE)、`影视/采集/搜剧AI.js`(SOUJIAI_AUTO_LINE)、`影视/采集/奈飞工厂.js`(NFGC_AUTO_LINE)、`影视/影视库/洛雪.js`(LXYY_AUTO_LINE)、`影视/解析/ikanbot.js`(IKANBOT_AUTO_LINE)、`影视/解析/阿福影视.js`(AFUYS_AUTO_LINE)、`影视/采集/可可影视.js`(KKYS_AUTO_LINE)。
- 统一规则：优先级 `单源专用变量（非空）` > `全局 AUTO_LINE` > 默认 `1`；值 `0`/`false`/`off`/`no`（大小写不敏感）算关闭。原先模块顶层 `const AUTO_LINE_ON = ...` 在 require 时固化（运行中改 env 无效），全部改成函数 `isAutoLineOn()`/`isLxyyAutoLineOn()`/`isSoujuAutoLineOn()` 调用时动态读取。
- 版本 bump：毒舌03 1.1.5、网飞猫 1.2.1、搜剧AI 1.1.3、奈飞工厂 1.1.1、洛雪 2.4.1、ikanbot/阿福影视/可可影视 1.1.1。
- 实测：`AUTO_LINE=0` 下 8 个脚本 detail 全部 `auto=N` 恢复原始线路（16/20/22/7/6/4/7/18 条），不设 `AUTO_LINE` 全部恢复 `自动优选`。


## #183 凡客.js v1.4.3 自动优选线路（国内/海外 + 全局 AUTO_LINE）
- 用户 m39000「凡客.js 也需要优选」。目标 `影视/采集/凡客.js`（fktv.me `/ysapi` 接口，AES-128-ECB key `9ed1a661a6ab787a` body 加密，`crypto-js`）。
- 站点结构：`movie/detail` 返回的 `data.links` 是**分集列表**（`id`=link_id，`name`=集名），原本 detail 只输出单条 `默认线路`；播放时 `_requestPlayDetail(meta)` 返回 `playback_v2.video_lines`（2 条：`国内线路` line=`cn` `/m3c/...` 与 `海外线路` line=`vip` `/m3v/...`，带 `sign`/`time` 参数，实测裸 UA 请求均 200 且 `ACAO: *`，ts 分片 `hd.91wanba.com` 也是 `ACAO:*`），以及 `play_links` 备用 `线路1/线路2`（`/ysapi/m3u8/p/` 旧线，同为全片 238 分片但 m3u8 响应慢）。
- 实现：保留原 detail 结构与 playId JSON；`play` 在原 `_requestPlayDetail` 之后、若 `isFankeAutoLineOn()` 为真则 `_pickFankeBestUrl` 两段式竞速（第一阶段 `_raceFkGroup` 并发实测 `playback_v2` 国内/海外 m3u8 200+`#EXTM3U`，全失败立即转第二阶段 legacy `play_links`，各组超时 6s/5s 且组内全失败提前结束不等满超时）→ 命中 `_buildAutoBestResult`（`ACAO` 为空或 `*` 时 `header:{}` 直连避免宿主 proxy-play，否则带 `UA`+`Referer:url`），原 `urls` 保持仅 1 个最优直链。竞速失败回退原 `_buildDirectResult`（2 条 urls+headers）与 sniff/`parse:1` 流程。开关 `FANKE_AUTO_LINE` > 全局 `AUTO_LINE` > 默认 1。另补 `module.exports = {home,category,detail,search,play}` 便于测试（保留 `runner.run({...})` 调用不变）。版本 1.4.2→1.4.3。
- 实测：灵笼 ep0 命中国内(1034ms)、ep1 命中海外(510ms)，均 `parse:0`、`header:{}`；`AUTO_LINE=0` 恢复双线路返回+3 个 header；`AUTO_LINE=0 FANKE_AUTO_LINE=1` 单源覆盖生效。本地测试 NODE_PATH 需 `/tmp/jptest/node_modules`（crypto-js 在这里）。


## #184 网飞猫.js v1.2.2 封面难加载修复（死图床缓存剔除 + 封面内联 data:image + 轮播横幅换海报）
- 用户 m39037「网飞猫.js 封面难加载」。目标 `影视/解析/网飞猫.js`。
- 根因：① `rdul.js` 现仅给 `["https://vres.jzxjlj.com","https://103.39.111.180:51050"]`，其中 `vres.jzxjlj.com` 已 DNS NXDOMAIN（DoH 223.5.5.5 / dns.google Status 3，CNAME `*.eo.dnse3.com` 无 A 记录），`vres.wkcyvs.cn` 443 连接超时；原 `initImgHost` 缓存命中分支不重新测活直接返回缓存 host，且 `cachedIsIp` 时直接换 `cached.hosts` 里第一个域名（可能是死域名）。② 活图床落到 `https://103.39.111.180:51050`（HTTPS+裸IP+非标端口，自签证书，`http://` 访问 400），宿主 WebView 严格 TLS 校验拒绝加载；③ home 首屏 15 个轮播 `/vod1/vod/upload/` 横幅原图高达 3360×1080、每张 0.4~1.15MB，而 `/vod1/vod/cover/` 海报仅 12~45KB（190ms 可下完）；服务端不支持 OSS/七牛 resize 参数（加了也返回 1.15MB 原图）。④ 图片服务器无需 Referer，返回 JPEG/WEBP，`httpRequestRaw` 会把 body 转 utf8 字符串不能用于二进制。
- 修复（v1.2.1→1.2.2）：新增 `fetchCoverBinary`（原生 https `rejectUnauthorized:false`、跟 3xx、超 `COVER_MAX_BYTES` 直接断流、magic bytes `FFD8FF/PNG/GIF/WEBP` 识别）+ `inlineOneCover`（`coverInflight` Promise 去重 + `coverInlineCache` 30min 缓存，单图依次尝试原 URL / ACTIVE_IMG_HOST / DEFAULT_IMG_HOSTS 的 `/vod1/` 路径）+ `prepareListCovers`（home 与 filter 并发执行、category/search 直接调用；并发 `WFM_COVER_CONCURRENCY` 默认 10）+ `replaceBannerWithPoster`（对 `/upload/` 项并发拉详情页 `div.detail-pic` 竖版海报替换，整轮最多等 4.5s，详情 HTML 走 `fetchHtml` 缓存）+ `detail` 在 `enrichDetail` 后先内联最终 pic（刮削 poster 拉不到时回退内联网站 pic）；`initImgHost` 缓存命中必须 `headImgHost` 实测可达才用，候选池合并 `DEFAULT_IMG_HOSTS` 确保 IP 兜底总在池内；`mapImageUrl` 把 `/vod1/` 绝对地址里的死 `vres.*` 也改写到 `ACTIVE_IMG_HOST`；fallback `OmniBox.log` 改 stderr 不再 `console.log` 污染 stdout。
- 环境变量：`WFM_COVER_INLINE=1`（0 关闭内联）、`WFM_BANNER_POSTER=1`、`WFM_COVER_CONCURRENCY=10`、`WFM_COVER_TIMEOUT=7000`、`WFM_COVER_MAX_BYTES=262144`。
- 实测：home 83/83 全部 `data:image/*`（JPEG `ffd8ff` / WebP `524946` 魔数验证）JSON ~3MB、二次调用 2ms；category 18/18 751ms；search 功夫 `servedKeyword=功夫` 18/18 922ms；detail 386221 海报内联成功、`AUTO_LINE` 优选不受影响（80469 是奈飞工厂 id，网飞猫会 404 回首页属正常，别再用它测网飞猫）。commit 推送+Contents 回读 equal True。

## #186 饭搭子影视.js v1.3.0：源站 522 宕机定位 + 多域名池/发布页自动容灾与故障负缓存（2026-12-28）
- **现象与根因**：用户报「饭搭子影视 加载不出来」。实测 `fdzys.com`/`fdzys.net`/`fdzys666.xyz` 官方发布页 `fff666.xyz`/`fff666.site` 沙箱 TLS 握手成功但 HTTP 0 字节超时，外部 `web_fetch` 均返回 Cloudflare **HTTP 522**（连不上源站）。第三方 Upptime `gujixiaojie/link-status` issue #502（2026-12-18 起 522）仍 open，`laoma528/awesome-zhuiju-free` 2026-12-20 release 标为 `可访问 -> 无法访问`（11 月也曾宕机 7 天后恢复）。结论：源站全球宕机，非脚本解析问题、非地区封禁。
- **官方发布页与域名规律**：发布页 `https://fff666.xyz`、`https://fff666.site`、`https://fdzys666.xyz`；正文含 `{ url: 'https://...' }` 与 `var SITES = ['...']` 可正则提取最新内容域名；内置内容域池 `fdzys.com`、`fdzys.net`、`fdzys666.xyz`。抓发布页时必须排除发布页自身 origin（`selfOrigin`），防止把发布页域名当内容站。
- **v1.3.0 实现要点**：
  - `getHtml` 对 `isSitePageUrl`（匹配已知域名池 + `/^(www\.)?(fdzys|fff666)\d*\./`）走跨域候选池，非本站 URL（CDN m3u8、外部分享页）原逻辑直连不动。
  - 双泳道并发消费候选队列；后台并行 `discoverPubDomains`（6s 上限，空结果负缓存 120s），发现的新域名 `splice(cursor,0,o)` **插队**优先尝试，不必等旧域名超时耗尽。`ACTIVE_SITE` 记录当前可用源，`buildHeaders`/`playHeaders` Referer、`absUrl` 默认 base 跟随 `ACTIVE_SITE`。
  - 坏域冷却 300s（`badHostMem` + SDK `fdzys:badhost:<sha>`）；全池失败写 30s 站点故障负缓存 `fdzys:site:down:v1`，死站期间后续 home/category 0ms 快速返回空列表（home 回退返回静态 `filters` 防前端报错），不再叠多层超时。
  - 删掉原「SDK 8s 超时 → native 15s 超时 → 整轮再重试一遍」叠加（原死站 home 卡 47.2s）；`httpGet` 支持 `options.deadline` 限制 native 回退剩余预算。
  - `logI`/`logE` 优先调 `OmniBox.log(level, msg)`（保留文件顶部 `_installStdoutGuard` 把 SDK 序列化字符串日志改走 stderr，防污染 runner JSON 响应）；`detail` 入参兼容 `videoId`/`vod_id`/`id`/`ids`；`play` 判断本站 URL 改 `isSitePageUrl`；页面缓存 key 改为 `site+relPath` 使切换域名后缓存仍可共享。
- **测试方法**：真实死站测超时与故障负缓存（首屏 10.8s、后续 0~1ms）；本地双 HTTP mock 服务（一个模拟内容 SSR、一个模拟独立发布页）验证坏域池切换、发布页发现新域名恢复、多线路详情与 `自动选线`/`parse:0` 播放。第三方源参考 `Aurecod/Film-TV` 的 Hunter 发布页解析逻辑（GitHub code search `"fdzys"` 找）。

## #187 51视频网（51sptv.com）新脚本 v1.0.0：国内直连线路池 + AES 封面 + DPlayer 分段（2026-12-28）
- **新文件**：`影视/颜色/51视频.js`（`@name 51视频`，v1.0.0，零第三方依赖，原生 http/https + zlib + crypto）。
- **网络特性**：`51sptv.com`（CloudFront）从大陆出口被 GFW TCP 重置（ECONNRESET），`proxy.corsfix.com` 海外代理可访问但非必需。国内直连可用的 Mirages 主题内容源站：`both.hscecwoyj.cc`、`d1mpo7hcskrpu0.cloudfront.net`、`line*.hscecwoyj.cc`（官方落地页 `https://clfsxmniz.cc/` 内直接公布多条 `line<hash>.hscecwoyj.cc` 线路子域名）。跳转域 `https://both.iotenjoz.com` 302 指向当前 `both.*.cc` 源站（用 `maxRedirects:0` 读 Location 秒得，别下载慢落地页正文）。防失联来源：落地页 `clfsxmniz.cc` / `51ship5.com`、跳转域 `both.iotenjoz.com`、GitLab 官方发布库 README API `https://gitlab.com/api/v4/projects/51sp666%2F51/repository/files/README.md/raw?ref=main`。`clfsxmniz.cc` 本身是落地页不是内容源，需用 `isSiteHtml`（检查 `/usr/plugins/tbxw/`、`/usr/themes/Mirages/`、`id="post-card-"`）过滤。
- **封面加密**：图床 `pic.ljsjlr.cn` 国内直连 84ms、ACAO `*`，返回 AES-128-CBC 密文（key `f5d965df75336270` / iv `97b60394abc2fbe1`），解密后魔数 `FF D8` 验真内联 `data:image/...;base64,...`（非密文直返，失败回退原 URL）。
- **卡片与详情 DOM**：
  - 卡片 `<article>` 内 `id="post-card-{id}"`，封面在 `z-image-loader-url`（排除 `post-card-ads`、`/ssp-card-/`、`logo.png`/`51cg.png`）；分页页码在 `<span class="page-info" data-total="250">1/250</span>`（`data-total` 是总页数，页大小 30）；无结果页含 `wishwall-global-empty-title` 且无 `<article>`。
  - 详情 `og:image` 是默认分享图 `social-default.jpg`（且硬编码 `51sptv.com` 域名）**不可用**；真实正文首图在 `.post-content` 内 `data-xkrkllgl` 属性（兜底非 `xqbj-recommand`/`foot-` 的 `z-image-loader-url`）。
  - 视频在多个 `<div class="dplayer" data-config='{...}'>`，`data-config` JSON 中 `video.url` 是 m3u8（`hls.wobiuy.cn`）。同标题下连续多个 dplayer 是并列片段而非替代线路 → 归入单线路多集（取 gap 中最后一个 `<h2>/<h3>` 作章节名，重名加 `（2）` 序号；`data-video_title` 尾 3 位是全局视频序号 `003/004` 不能当段号）。`m3u8` / `.ts` / `#EXT-X-KEY` AES key 全部裸请求 200 且 `ACAO:*` → `play` 返回 `parse:0` 且 `header:{}` 直连，避免宿主 proxy-play。
- **坑**：JSDoc 的 `@description` 里别写 `line*/cloudfront`（`*/` 会提前闭合注释导致 SyntaxError）。



## #188 爱豆.js v1.6.9：彻底修复「视频加载不出来」（header 恒空避开 proxy-play + 中转只代理 m3u8 与 KEY）
- 用户反馈 (m39420)「爱豆.js 视频加载不出来」。原 v1.6.8 逻辑：`play` 无论 direct 还是 relay 都返回非空 `header`（含 `User-Agent`/Referer/Origin），桌面直链且 `inspectPlaylist` 未命中时直接返回原站 m3u8+header。
- **根因①（宿主 proxy-play）**：OmniBox 前端只在 `header` 非空时把 URL 包成 `/api/spider-source/proxy-play`（30s 硬超时，且 `header` 只作用于主清单请求，后续 KEY/分片不带 UA 头；中转 URL 指向内网/容器 IP 时 Go 代理还可能够不到或桥接回环失败）。v1.6.8 连中转模式也带非空 `header` → 连中转也一并被塞进 `proxy-play`。
- **根因②（站点 UA 分流实测）**：`w18.aida5.buzz`（所有镜像 w11/w14/w15/w17/w18 规则一致）对 `/api/m3u8/*.m3u8` 与 AES KEY `/api/m3u8/md5/<hash>.php`：
  - 含 `iPhone` / `Android` / `AppleCoreMedia`（及 `stagefright`）UA → **404**（`Android` 关键字是触发条件；`CFNetwork`、`QuickTime` 不含这些词的 UA 200）。
  - `curl/*` / `okhttp/*` / `Python-urllib/*` UA → **挂起超时（tarpit）**，不是 TLS 指纹（`curl -A desktopUA` 1s 内 200）。
  - 桌面 Chrome（含 Mac Safari UA）、`ExoPlayer`、`VLC`、`mpv`、`CFNetwork`、`QuickTime` UA → **200**。
  - m3u8 和 KEY 的 CORS：请求不带 `Origin` 时无 `ACAO`；带任意 `Origin` 时**回显该 Origin 到 `ACAO`**（预检 OPTIONS 200/204），`Content-Type` 为 `application/octet-stream`（原生 hls.js 直链可读）。
  - 分片 CDN（`font1.ghjfg.shop`、`v1.passtorch.art` 的 `.pdf`）：**所有 UA（含 iPhone/AppleCoreMedia）全 200 且 `ACAO: *`** → 分片完全不需要中转！
  - 清单两类：VIP 大片（4343 段，459KB）无 `#EXT-X-KEY` 且段全绝对 URL；免费片（typeId=6）有 `URI="/api/m3u8/md5/<code>.php",IV=0x000...` 显式 IV（也存在缺 IV 老片），KEY 16B 固定。
- **修法（v1.6.9）**：
  1. `play` **恒返回 `header: {}`**（`parse:0, jx:0`）→ 前端不包 `proxy-play`，浏览器 hls.js / 原生播放器直连，上游回显 Origin 的 ACAO 天然匹配浏览器源。
  2. `relayDecision`：仅当 UA 匹配 `iPhone|iPad|iPod|Android|Mobile|HarmonyOS|AppleCoreMedia|stagefright|Dalvik` 等上游必 404 的客户端时走本地中转（`AIDOU_RELAY=0` 强制直链 / `=1` 强制中转）；桌面与 ExoPlayer/VLC/CFNetwork 等直接返回上游 m3u8（**删掉 `inspectPlaylist` 预取**，桌面 play 1ms 返回、不占端口、不预拉 459KB 清单）。
  3. 本地中转瘦身与 KEY 代理：`normalizePlaylist` 把 `#EXT-X-KEY` 的 URI 改写为 `${relayBase}/aidou/key?u=<b64url(abs)>`（`relayBase` 取请求自身的 `Host` 头，客户端能拉清单就一定能拉 KEY），缺 IV 仍按 `seq+idx` 补显式 IV；**分片默认保留 CDN 绝对地址直连**（`AIDOU_RELAY_SEG=1` 才中转分片）。新增 `/aidou/key` 路由：`fetchUpstreamBuffer`（原生 http/https、强制 `DESKTOP_UA`、Referer 同源、`Accept-Encoding: identity`、跟 3xx ≤4）拉 16B 密钥 + 30min 内存缓存（上限 512 清表）+ CORS 回显 Origin；`isAllowedKeyHost` 白名单放行 `aida5.buzz` 及子域/镜像/SITE_API 并拒绝私网 IP。
  4. `relayBaseFor`：优先 `context.baseURL` 的 hostname（客户端访问宿主实际用的地址），再 `Host` 头，`localhost/0.0.0.0` 回退 `detectLanIp()`。`ensureRelayServer` 启动失败自动回退直链空 header。
- **验证**（`/tmp/aidou/test_v169.js` 真网全过）：桌面 VIP 直链 `header:{}`、带 Origin 请求 m3u8 200 且 `ACAO=Origin`、seg0 首字节 `47`；iPhone 中转 VIP 清单 `Content-Type: application/vnd.apple.mpegurl`、分片绝对直连；免费加密片（40957）中转清单 KEY 指向同 relay 端口 `/aidou/key?u=`、带 iPhone UA 拉 KEY 200/16B/ACAO 回显、OPTIONS 204、缓存二次命中 1ms、用该 KEY+IV 解 seg0 首字节 `47401110`（TS 同步字节）；`AppleCoreMedia`→relay、`ExoPlayer`→direct、Mac Safari UA 200、忙端口回退直链、`AIDOU_RELAY=0` 直链、私网 KEY 403 全过。
- **运维提醒**：移动端/AVPlayer 走本地中转需播放器所在设备能访问中转端口（默认 10010）。Docker bridge 部署须映射 `-p 10010:10010`（或用 host 网络 / 改 `AIDOU_RELAY_PORT` 已映射端口 / `AIDOU_RELAY_BASE` 指定反代后的中转地址）。桌面浏览器直链无需任何端口映射。

### 189. 17c.js v1.0.3 封面「显示不正常」——SDK 缓存命中分支漏刷 landingdomains（2026-12-30）
- 症状与根因：v1.0.2 冷启动（SDK 缓存空）沙箱 18/18 内联全绿，但**宿主第二次起进程命中 SDK 缓存**后 100% 破图（裸 `post.js?sign=...` URL）。实测复现：预填 `settings`/`home` SDK 缓存再起新进程，`home` 耗时 **20.4s**，`inline=0 raw=18`，日志全 `[cover] 内联失败，回退原 URL ref候选=7`。
- 三个叠加根因：
  1. `loadSettings()` 的 `cacheGet('settings')` 命中分支直接 `return cached`，**没执行把 `settings.landingdomains` 刷进 `HOSTS`**，导致 `HOSTS` 停留为代码内置的 6 个 11 月旧域名（`1tym.scvnp2yrmg.cc` 等），而这 6 个旧域名做封面 `Referer` 全部被图床 `mgsam.nvvlhn.com` 判 **403**；`coverReferers()` 又只取 `HOSTS` 与 `imgBase()`（图床自身域名 Referer 也是 403），唯一合法的一批 Referer（`settings.landingdomains` 20 个域名，任意一个都 200）一个都没进候选！
  2. `sign` 带 `t=` 时效参数且与**当前有效落地站域名池**绑定校验：内置 `DEFAULT_HOSTS` 的旧域名不在新 `landingdomains` 里，所以签出来的 `sign` 用旧域名 Referer 也是 403；且旧缓存 `home` 把 300s 前的裸 `post.js?sign=` 存进 SDK 缓存，过期后即便 Referer 正确也会失败。
  3. 串行 `for (ref)` 每个错误 Referer 走「原生 8s 超时 + axios 8s 超时」最多 16s × 7 个 ref，叠 4 并发 → 首屏远超宿主 15s 超时。
- 修法（v1.0.3）：
  - `loadSettings` 抽 `applyDomains`：无论命中缓存还是新拉，都刷新模块级 `LANDING_DOMAINS` 并把它放 `HOSTS` 前面。
  - `coverReferers` 顺序改为：`preferredImgReferer`（实测 200 的 Referer，经 `cacheSet('img_ref')` 跨进程持久化 3 天）→ `LANDING_DOMAINS`（全部 20 个官方落地域名）→ API 成功域名；不再把图床自身域名放前面当救命稻草。
  - 真·首个成功即返回（`raceFirst` 谁先成功立刻 resolve，不等 `Promise.all` 里最慢的 4.5s 超时请求）：有记忆 Referer 先只发它 1 个，失败再 2 并发抢答、再每 4 个一批抢答；每 Referer 只发一次原生请求（`COVER_TIMEOUT` 默认 4500ms、`rejectUnauthorized:false`），去掉循环内 axios 二次重试；`resolveCovers` 用 6 并发池限流（`C17_COVER_CONCURRENCY`）。
  - 缓存按**图床路径**（去掉 `?sign&t`）存 30min（`coverCache`），同海报跨页面/跨接口直接命中；带 `sign` 的完整 URL 单独小缓存。`home` 每次重新调 `getList` 取新鲜签名（~0.4s），不再缓存 300s 旧签名 URL。
- 验证：冷进程、新进程命中 SDK 缓存热启动、宿主 axios 拉图片全挂（只放行 API）三种场景，home/category/search 均 18/18 `data:image/webp;base64`，detail 1/1，热启动 home 3.5~3.8s（缓存命中封面 cat 0.3s）。

### #190 海角网.js v1.2.9 主页加载不出来（403 拦截页被当有效页 + 旧主域 RST + .bnc 改 ECB 密钥）
- 现象：home 返回 `{list:[]}`，日志显示「切换到可用域名 https://haijiaowang.com」「home 返回 0 条（有封面 0）」。
- 根因：
  1. 域名池前 3 个：`www.hjw01.com` / `hjw01.com` 当前全部 ECONNRESET（写死的 Cloudflare IP `104.21.77.76`/`172.67.205.98` 也 RST）；`haijiaowang.com` 返回 **HTTP 403** 拦截页（>200B）。
  2. 原 `requestOnce`/`nodeRequest` **不检查 HTTP statusCode**（SDK 返回 403 body 也直接当正文返回），且 `fetchHtml` 只判 `body.length >= 200` 就 `markHostAlive` 并把 `HOST` 切过去，结果 403 页交给 `parseList` 解出 0 条，`home` 直接空结果返回，**不再继续轮询**池内第 4 个可用镜像 `hjsqn.com`（以及 `066.bdpuodp.com`、`*.bu5du.cc` 均 200/214KB）。
  3. 坏域名 `active` 会被写入 SDK 缓存（30 天 TTL），重启后 `restoreHostCache` 又置顶恢复，导致坏域名永久粘住。
  4. 附带发现卡片封面 `.bnc` 加密已换：`aes-128-ecb` key `525202f9149e061d`（原 v1.2.2 只有 CBC `f5d965df75336270`），旧脚本解不开全部回退裸 `.bnc`（`application/octet-stream` 密文）→ 破图；另外详情页 og:image 图床 `expose.eisees.com` 返回 HTTP 200 但 0 字节空文件。
- 修法（保持用户要求的 v1.2.2 详情/播放结构完全不动，仅修域名判定/轮询与封面）：
  - `requestOnce` SDK 与 Node 两通道都校验 `statusCode`；SDK 拿到 HTTP >=400 直接抛 `__httpFatal` 换下一域名（不再对同一 403 死站重复打 node 请求）。
  - 新增 `isBadHtmlPage`（排除 403 Forbidden / Cloudflare Error 1020 / Just a moment / 安全验证 / 访问受限 等）与 `isListPageHtml`（`parseList(b).length > 0`）；`fetchHtml(url, validator)` 只有拿到通过校验的正文才 `markHostAlive` 并切换 `HOST` 持久化，否则继续轮换（总轮换预算 40s）。
  - 默认 `HOST` 与 `BUILTIN_HOSTS` 把实测可用镜像置顶：`https://hjsqn.com`（默认）、`066.bdpuodp.com`、`beside/basic/by.bu5du.cc` 在前，旧 `www.hjw01.com/hjw01.com/haijiaowang.com` 置后。`HJW_HOST` 仍可手动指定优先。
  - `decryptCover` 增加 AES-128-ECB `525202f9149e061d`（env `HJW_BNC_KEY` 可改）再回退旧 CBC；`COVER_CONCURRENCY` 默认 6→10；失败封面只负缓存 120s（不永久缓存失败 URL）；封面抓取/解密失败时把路径换到镜像图床 `xi.imkrq.com` 重试一次（解决 `expose.eisees.com` 0 字节）。
- 验证：默认冷启动自动跳过坏域落到 `hjsqn.com` 返回 20 条、20/20 `data:image/jpeg` 内联；预置 `active=haijiaowang.com` 毒化缓存 + 禁 SDK 纯 Node 通道也自动切回并 20/20；详情 1 线路 + 封面内联正常。首页 20 张 `.bnc` 每张约 198KB、CDN 单张耗时 1~3s，冷进程首次内联封面约 9~10s（同进程后续命中 `coverCache` 秒回）。

### #191 每日大赛.js v1.0.8 与 花都影视.js v1.0.1 加载不出来
- 每日大赛（`影视/颜色/每日大赛.js`）：
  - 根因：所有内置域（`anyone.lmxbpwjh.cc` 等）一律返回 HTTP 403 JS sha256 PoW 页（`var c="9aa791458edea66e370c73ad"`，找 `sha256(c+":"+n)` 前 3 位为 `000`，写 `document.cookie="mdv="+n`）；原脚本不解 PoW 且 `httpGet` 优先走 `OmniBox.request` 拿到 403 也直接返回 body 轮换 → 11.7s 后 home 0 条。真实落地域现跳转到 `https://anyone.ieiibwcb.cc/`。
  - 修法：原生 `nodeRequest` 优先（合并 Set-Cookie 到 `cookieJar`，302 跟随自动携带 Cookie，遇 403 `isPowChallenge` 用 crypto sha256 解出 `mdv` 重试；解算结果按 `c:prefix` 缓存复用，不同域共用 `n=4065` 实测通）；`httpGet` 先试原生失败再回退 SDK；`PRIMARY` 默认改 `https://anyone.ieiibwcb.cc`（旧域保留池底）。
  - 封面坑：`isCdnImg` 漏了 `/upload-images/`（GIF 封面也是 CBC 密文，单张甚至 1MB），已补 `upload-images` 和 `pic.*` 图床域；`decryptCoverBytes` 保留 CBC `f5d965df75336270`/`97b60394abc2fbe1` 并加 ECB `525202f9149e061d` 兜底；失败负缓存改 120s。`play` 的 `header` 改 `{}`（`hls.wobiuy.cn` m3u8、`ts.zhixunkeji.xyz` 分片与 key 均 200 `ACAO:*`，避免 proxy-play）。
- 花都影视（`影视/采集/花都影视.js`，@dependencies axios）：
  - 根因：站点把卡片 `<a href>` 和 `<img data-original>` 属性值整体编码为数字实体（`&#47;&#118;...`），而原 `attr()` 直接返回原字符串不解码 → `parseList` 的 `/voddetail(\d+)\.html/` 匹配 0 条；详情页 `href="/vodplay/..."` 与 `data-original` 同样被编码，且新版详情封面改 `<img class="cover-photo" src="...">`、字段改 `<div class="vd-line"><strong>键</strong><div class="vd-tags">值</div></div>`；分页文本 `共 <strong>20447</strong> 条数据，当前第 <strong>1</strong> / 512 页`（512 无 strong 标签且被实体编码）。
  - 修法：`attr()` 内部 `decodeEntities`；封面回退 `data-original || src` 并排除 `load.webp` 占位；`detail` 遍历 `<img>`/`<a>` 解码属性取 `cover-photo` 封面和 `/vodplay/{id}-{sid}-{nid}`；`parseDetailInfo` 补 `vd-line` 扫描；`name` 优先 `<title>` 中的中文片名（`info['标题']` 是日文副标题）；分页匹配改为取 `.stats-text` 标签去标签+`decodeEntities` 后正则 `/共\s*(\d+)\s*条数据，当前第\s*(\d+)\s*\/\s*(\d+)\s*页/`；`play` 返回 `parse:0` 带顶层 `url` 且 `header:{}`（`cdn1.0463.net`/`cdn.2767.org` m3u8 `ACAO:*`）。

### #192 海角论坛.py v1.5.3 封面不显示（路径判定失效 + .bnc 改 ECB + 死/慢图床域名）
- 目标 `影视/颜色/海角论坛.py`（Python 爬虫，`from spider_runner import OmniBox, run`，`@name 海角社区`，原 v1.5.2，`OmniBox.log/getCache/setCache/request` 均为 await 异步）。
- 根因：
  1. `_is_encrypted_image` 只认 `/upload_`（下划线）和 `/hc` 开头，而站点新封面全是 `/rk66/upload-images/.../*.bnc`、`/yp225/upload-images/.../*.bnc`（中划线），全部返回 `False` → `_cover_for` 把加密 `.bnc` 裸 URL 直接交给前端当图片加载 → 封面全挂。
  2. `_aes_decrypt` 只有 CBC（`f5d965df75336270`/`97b60394abc2fbe1`），解不开现在的 AES-128-ECB `525202f9149e061d` 封面。
  3. 搜索 `imageUrl`/`thumbnails` 混杂 `imgpublic.ycomesc.live`（直连 ECONNRESET）、`xi.imkrq.com`、`xi.dzuxta.cn`；详情 `og:image` 在 `expose.eisees.com`（HTTP 200 但 0 字节），同路径在 `xi.dzuxta.cn` / `xi.imkrq.com` 均 200 有真图；同时搜索还有 `/upload_01/xiao/*.jpeg` 明文图挂在 `new.xmbvxj.cn`/`pic.pfmluq.cn` 等域，旧逻辑不内联明文图，WebView 直连这些域容易失败。
  4. 原 `_evp` 只试 `find_library('crypto')` 或 `libcrypto.so`，部分平台加载不到 libcrypto 时静默不解密回退占位图。
- 修法（v1.5.3）：
  - `_is_encrypted_image` 识别 `.bnc`、`/upload-images/`、`/upload_` 等；data 模式下 `_cover_for` **对所有封面统一内联 `data:image/...`**（明图直接 base64，密图解密后 base64），避免 WebView 直连不可达图床。
  - `_aes_decrypt` 依次尝试 EVP ECB（`HJSQN_BNC_KEY` 默认 `525202f9149e061d`）→ EVP CBC 旧 key → EVP ECB 旧 key，并带**纯 Python AES-128 实现兜底**（InvShiftRows 位移公式为 `(i*13)%16` 不是 5，乘法子表预计算使 198KB 单张耗时约 1.4s；libcrypto 正常时仅 4ms）。
  - `_cover_candidates` 始终优先 `['https://xi.dzuxta.cn', 'https://xi.imkrq.com']`（dzuxta 实测最快 0.5~2s，imkrq 次之 1.5~5s，两者通吃所有路径含 `/hc194`、`/upload_01`）再回退原域名；缓存 key 改为 URL path（跨镜像共享），并发 `_COVER_SEM` 默认 8（`HJSQN_COVER_CONCURRENCY`），失败负缓存 120s，磁盘缓存目录改 `tempfile.gettempdir()/hjsq_cover_cache`（`HJSQN_COVER_CACHE` 可覆盖）并原子写入。
  - `_parse_cards` / `_content_image_urls` 正则改 `(?<![\w:-])z-image-loader-url` 防误抓 Vue `:z-image-loader-url="user.imageUrl"`；详情封面加 `og:image` 回退。
- 实测：home 20/20 内联（冷 ~9~15s 受 CDN 带宽限制，热磁盘缓存 ~2s）、category 15/15 内联、search 20/20 内联（冷 ~7s、热 ~1.3s）、无命中搜索 0 条、detail 封面内联 + 1 线路 play 正常；强制禁用 libcrypto 时纯 Python AES 解封面正常。

### #193 音乐目录 5 脚本检测与修复（DJ音乐/世纪音乐/枫叶音乐/芸芸音乐/AAZ音乐网）
- 目录同步：`Silent1566/OmniBox-Spider` 的 `音乐/` 5 个脚本下载到 `f1161291` 同名路径，`@downloadURL` 指向本仓库。真网测试发现并修复：
  1. `DJ音乐.js` v1.0.8：`play` 页内联 `music.file: ''` 是空字符串（djuu 改版由前端 `$.post('/ajax/playUrl',<built-in function id>)` 动态拉流）。修法：play 在解析不到 `music.file` 时 `POST https://www.djuu.com/ajax/playUrl`（form `id=<数字id>` + `X-Requested-With: XMLHttpRequest` + Referer play 页）取 `res.data.url`（m4a，206 `audio/mp4`）。
  2. `世纪音乐.js` v1.0.2：源站 `4c44.com` 所有页面套人机验证 HTML（`csrf_token` + `human_check=on`），未过验证时列表为空、detail 标题变成「🎵 人机验证」。修法：维护内存 CookieJar，`getDOM` 检测验证页自动 `POST csrf_token&human_check=on` 后重取（session 45min 缓存）。另外 `data/down.php?ac=music&id=` 是**下载接口**，有每日下载次数限制（超量返回 `<script>alert('您的下载次数已用完！')...`），试听不能靠它；官方网页端试听走 `POST https://www.4c44.com/js/play.php`（form `id=<songId>&type=music`，`X-Requested-With: XMLHttpRequest`），返回 JSON `{msg:1,title,pic,url,lrc}`（url 换 https 后 206 直链，且自带 LRC 歌词）。DOM 注意：列表里 `.pic a` 在 `.name a` 前面，不能 `node.find(".name a, a")` 取第一个；标题去 `<div class="playhimg h1">` / 清洗 `<title>` 的 `MP3免费下载...` 后缀；去掉原脚本写死的 `https://p2.music.126.net/xxx/...` 假封面。
  3. `枫叶音乐.js` v1.1.0：后端 `fy-musicbox-api.mu-jie.cc`（含主域 `mu-jie.cc`）DNS 失效 NXDOMAIN。整文件改用 `music.163.com` 公开 Web API（13 歌单分类 + 歌单/单曲二级展开 + 搜索 + Meting 多源 HEAD 探测 + enhance 全曲优先 + LRC）。
  4. `芸芸音乐.js` v1.0.3：播放解析器 `https://music-api.gdstudio.xyz/api.php` 全挂（HTTP 521）。改为 `api.qijieya.cn/meting/` 与 `api.injahow.cn/meting/` HEAD 跟 302 探测（校验最终 URL 是 `music.126.net` 或 `Content-Type` 含 `audio`）+ `music.163.com/api/song/enhance/player/url`（过滤 `<2MB` 试听片段除非无全曲），最多给 4 个音质候选 URL；`music.163.com` 歌词接口正常。
  5. `AAZ音乐网.py` v1.1.0：源站 `https://www.aaz.cx/` 服务器过载（nginx 502 / 源站 CPU 占满），用 `OmniBox.request`（标准库 urllib + 网易云接口，无第三方依赖）整文件重写，6 分类（推荐歌单/排行榜/热门歌单/热门歌手/新专辑/高清MV），MV 走 `/api/mv/detail` 的 `brs` mp4 直链。
- 通用经验：
  - 网易云 `/api/search/get` 返回的 `album` 字段**没有 `picUrl`**（只有 `picId`），而 `/api/song/detail?ids=[id1,id2]` 返回 `album.picUrl`（旧格式，不是 `al.picUrl`）—— 搜索列表封面用 `/api/song/detail` 批量补，一行代码全列表 100% 有图。
  - `Meting` `type=url` 端点有的实例 HEAD/GET 302 到 `music.126.net`，但若 IP 被网易限制会 302 到 `mp3` 无效或超时；并发多镜像 + 校验最终 host/Content-Type 最稳。Meting `type=search` 在 qijieya 返回 `[]` 不可用。
  - 4c44 榜单/歌单/歌手详情里的 `.play_list li` 链接（`href`）无封面图，封面可从详情页侧栏 `.play_singer .pic img` 或歌名搜索补。

## #194 小黄书 xChina（xchina.co）适配：CF H1 403 用内置 http2 直过、Referer 必须绝对 URL、KEY 无 ACAO 且 H1 Chrome UA 403 的分端播放方案（2026-12-30）
- 目标站 `https://xchina.co`（小黄书 xChina，华语成人综合站），新脚本 `影视/颜色/小黄书.js`（v1.0.0，`@name 小黄书`，纯 Node 内置模块 `http/https/http2/zlib/os`，零第三方依赖）。
- **Cloudflare 绕过关键事实（无需第三方库/FlareSolverr）**：
  - HTTP/1.1（curl/urllib/Node `https` 默认）访问页面/KEY 一律 `403 Attention Required`；改用 Node 内置 **`http2.connect(origin).request`** 并带齐浏览器头（`user-agent` Chrome 124 Mac、`sec-ch-ua`、`sec-ch-ua-mobile`、`sec-ch-ua-platform`、`sec-fetch-dest/mode/site/user`、`upgrade-insecure-requests`、`accept`、`accept-language`）即 **200**。
  - **不要带持久 Cookie**（同 session 高频刷详情会触发 403；不带 Cookie 冷启动导航 `sec-fetch-site: none` 通过率最高）。
  - **致命坑**：`Referer` 头绝不能传相对路径（如 `/search`）——CF 直接 403（脚本冷启动默认省略 Referer，重试才补绝对 `origin + path`）。`xchina` 的 `?page=N` 在分类/系列/标签路径列表上非正路子，分页走 **`/path/{page}`** 路径分页（搜索除外：`/search?q=..&type=video&page=N`）；搜索关键词服务端要求 **≥2 字**（单字如「麻」返回 0 条）。
  - 排序参数 `?sort=read|comment|length` 在 `video-category/*`、`video-tag/*`、`video-series/*` 均生效且分页为 `/{base}/{page}?sort=...`；`/videos/new` 忽略 sort 参数（不要给 `new` 挂排序 filter 或挂后无效也不报错）。
  - 页数读分页 form `data-page-jump` 上的 **`data-total`**（是总页数！），总条目数从 `<h1>` 里 `共 4,888 部` 提；下一页锚点带 `data-page-next`。
- 列表/详情/封面结构：
  - 卡片 `<a href="/video/{13位hex}" class="group block">` 内含 `<img src="https://r2.xchina.download/cover/{id}.webp" alt="标题">` 与 `cover-pill`（时长 `MM:SS`）；要求 inner 含 `<img` 可过滤导航/文字链接，标题优先取 `img alt`。封面 webp 是原图（RIFF/WEBP ~29KB，`ACAO: *`，无需 Referer、无需内联）。
  - 详情 `#video-player` 的 `data-src="/hls/{id}/master.m3u8"`（视频单流，无分集；JSON-LD `VideoObject` 有 `name/uploadDate/duration/description`）。
- **播放关键矩阵（m3u8 / KEY / TS）**：
  - m3u8（master 与子列表 `index.m3u8?n=<签名>`）H1/H2 对 Chrome/Safari/ExoPlayer/AVPlayer UA 均 200，但**全站 m3u8 与 KEY 响应均无 `Access-Control-Allow-Origin`**。
  - **KEY `/hls/key/...`**：HTTP/1.1 下 **Chrome UA / iPhone Safari UA / okhttp UA → 403**；H1 `ExoPlayerLib/2.19.1`、`AppleCoreMedia/...`、VLC、mpv UA → **200 (16B)**；HTTP/2 下 Chrome/iPhone UA → 200（okhttp 403）。KEY 相对 URI 指向 `xchina.co`，子列表带显式 `IV=0x...`。
  - TS 分片在 `https://cdn.xchina.download/...`（绝对 URL），H1/H2 均 200/206 且 `ACAO: *`。
- **播放方案（实测 KEY + TS 解密出 `0x47` MPEG-TS 头验证通过）**：
  - 原生端（`context.from` 为 `tvbox/uz/catvod/emby` 或 UA 含 ExoPlayer/AppleCoreMedia/VLC 等）：返回源站 `master.m3u8` 直链、`parse:0`、`header:{}`（不带 header 避开宿主 `proxy-play` 30s 超时且原生默认 UA 能过 H1 KEY）。
  - 网页端（默认 `web`）：本地起轻量 HTTP 中转（端口 `XCHINA_RELAY_PORT` 默认 10152，占用自动回退随机端口，`server.unref()`）**只代理 m3u8 清单与 KEY/特殊分片**，子 m3u8 与 KEY 链接用 `req.headers.host` 回填（客户端可达地址），子列表里的 `cdn.xchina.download` TS 分片保持绝对地址直连（不占中转带宽）；中转拉 KEY 先用 H1 ExoPlayer UA 再回退 H2 Chrome UA，所有中转响应带 `ACAO:*` 并处理 `OPTIONS` 204；`header` 恒 `{}` 避开宿主 `proxy-play`，同时在 `urls` 里提供直链备选。
  - Docker 部署网页端走中转需映射中转端口（或用 `XCHINA_RELAY_BASE` 指定可达地址 / `XCHINA_RELAY=0` 纯直链供原生端用）。

## #193 小黄书.js v1.1.0：「获取不到数据」= 主域被运营商 SNI 阻断，加官方镜像池 + m3u8 域名跟随源站（2026-12-30）

- 现象：脚本本地真网全过但用户宿主「获取不到数据」。根因方向：`xchina.co`（CF 104.26.8.x）在部分国内网络被 SNI 阻断；脚本 v1.0.0 域名池只有 `xchina.co` + `tw.xchina.co`（同一组 CF IP，同生共死），且 detail/play 里 m3u8 被**强制规范回 canonical `https://xchina.co`**——即使走镜像拿到页面，播放域仍锁死主域。
- 官方镜像核实（H2 浏览器指纹直连全通）：`xchina.me` 是**完整同构镜像**（home/category/search/detail 全 200，146218B 同字节结构），`/hls/<id>/master.m3u8`、子清单（48370B）、`/hls/key/...`（16B）全部可用，分片统一落在 `cdn.xchina.download`（与主域同一 CDN，ACAO:*）。`xchina.click`/`xchina.app`/`order.xchina.tv` 只是发布页/导航页（无视频数据），`xchina.work` 空 200——发布页类域名不要进内容池。
- 修复要点（v1.1.0）：
  1. 池加 `https://xchina.me`（`xchina.co → xchina.me → tw.xchina.co`）；
  2. `isSiteHost()` = `/(^|\.)xchina\.(co|me)$/i`，fetchPage 站内判断、relay 分片改写判断统一走它；
  3. m3u8 构造改为「跟随实际提供页面的 origin」：detail 用 `r.origin`，play 用 `activeOrigin`，绝对 URL 中站点域名一律改写到当前源站；
  4. 可用源站写 SDK 缓存 `xchina:origin:v1`（TTL 12h），下次进程冷启动直接复用上次可用镜像；
  5. relay 策略 B 的 `Origin/Referer` 由写死 xchina.co 改为取目标 URL 的 origin。
- 教训：**CF 上的成人站常被运营商按 SNI 单域阻断，官方镜像（不同域名不同 IP）是标准解法；m3u8/封面等绝对 URL 的「canonical 化」是反模式，必须跟随当前可用源站**。

## #194 独播库.js v1.2.0：API 不可达时回退 www.dbku.tv HTML 镜像 + 死域 referer 修复（2026-12-31）

- 症状：独播库加载不出来。根因：`api.dbokutv.com`（CF 104.26.x）在部分网络被 SNI 阻断，而官方新前台 `www.dbku.tv`（MacCMS myui）可用；原 v1.1.2 写死单 API 域，且 play header 带已 DNS 失效的 `w.duboku.io`。
- 方案：API 优先 + HTML 镜像回退。`HOST`（env `DBOKU_HOST`）=api.dbokutv.com，`HTML_HOST`（env `DBKU_HOST`）=www.dbku.tv，`REFERER_HOST`=HTML_HOST（API 不校验 Referer，死域 referer 也 200）。五方法 try API → 异常 `markApiDown()`（内存 + SDK 缓存 `dbk:api:down:v1`，TTL 5min）→ HTML 镜像；`isApiDown()` 命中直接走镜像。
- HTML 镜像（myui 前台）要点：卡片 `a.myui-vodlist__thumb`（href `/voddetail/{id}.html`、title、data-original、pic-tag 备注）；分类分页 `/vodshow/{id}--------{pg}---.html`（第 9 段是页码），pagecount 从 `<ul class="myui-page">` 内 `--------(\d+)---\.html` 取最大值（注意 `myui-page` 会先命中 CSS 样式块，必须限定 `<ul class=...>`）；搜索 `/vodsearch/-------------.html?wd=`（无分页，结果在 `ul#searchList`）；详情 h1 + data-original + meta description + `/vodplay/{id}-{sid}-{nid}.html` 按 nid 去重（滤「上一集/下一集」导航）；播放页 `var player_data={...}` 末尾是 `}</script>` **无分号**，正则要先试 `\}\s*</script>` 再回退 `\}\s*;`，url encrypt=2 为 base64(url编码)。
- play header 死域 `w.duboku.io` → `REFERER_HOST`（www.dbku.tv）；vid.dbokutv.com 的 m3u8 无 ACAO，保留非空 header 让宿主走 proxy-play。
- 教训：python patch 脚本最后别忘了 `io.open(P,'w').write(s)`（本次 part1 漏写导致两次"补丁丢失"假象）。

## #195 采集目录 56 个不可用脚本批量诊断与修复（待修复目录移回规则，2026-12-31）
- **先区分「真死源」与「脚本可修」再投入**：域名出售页（卧龙 `wolongzyw.com`、四万 `40000.me`、细胞 `xxibaozyw.com`，DNS 同指 `157.90.33.73/74` Angie 停放）、接口显式 `closed`（飘零 `p2100.net`）、`Current API forbids keyword search`（茅台 `mtzy*.com` 连网页 `/index.php/vod/search/` 也返回 0 字节）或上游 Gitee 配置仓库注销（哇哇影视）属于源站侧不可修，不要拿同名/无关站冒充；把修复验证通过（home/category/search/detail/play 五方法 + 拉流首字节验证）的脚本移回 `影视/采集/`，未通过的留在 `待修复/` 并在 `README.md` 逐文件写明不可修证据。
- **苹果CMS（`/api.php/provide/vod`）脚本常见共性修复**：① 旧中转代理 `pz.168188.dpdns.org` 域名过期时直连真实 API 池或加 `corsfix` 兜底；② `category` 顶级分类 `t=<id>` 返回 0 条时需先缓存 `class`，有子分类（`type_pid`）则并发合并前 5 个子类结果；若 class 是扁平无 `type_pid` 结构且 `t=<id>` 返回空，则改查叶子分类池合并；③ 部分 API 域名国内直连超时（如 `iKun`/`暴风`/`量子` 等），需建 API 多域名池 + 坏域冷却切换；④ `play` 返回直链 m3u8 时带 `parse:0`，部分线路 m3u8 会 404，测试或优选时应对多集/多线路抽样实测而非只看 URL 非空。
- **布布影视系列（`布布影视.js`/`布布影视2.js`）关键鉴权**：`/api.php/web/vod/get_detail?vod_id=..` 必须带请求头 `X-Client: 8f3d2a1c7b6e5d4c9a0b1f2e3d4c5b6a` 与 `web-sign: ddtvf65f3a83d8d9ad6f`，缺头返回 `{"code":457,"msg":"INCORRECT_PASSWORD"}`；播放地址用 `/api.php/web/decode/url`（`Content-Type: application/x-protobuf`，签名 `sha256('finger=...&id=com.web.player&nonce=...&sk=...&time=...&v=1')` 大写 hex）纯 JS protobuf 即可解码，无需加载外部 WASM；Node 请求超时回调里 `req.destroy(new Error(...))` 若不监听 `error` 会触发未捕获异常崩进程，应先 reject 并无参 `destroy()`。
- **反爬/WAF 可用突破案例**：`片库` 改 `4k*.pianku.online` 先取 `qh_vid` 会话再 `/api/resolve` 带 `X-QH-Playback`；`NO视频` 用 iPhone Safari UA 过 CF + muedsa ckey/vkey RC4 解 MP4（play 必须补顶层 `url`）；`低端影视` 换 `ddys.app` + 公开 cookie 池且 `detail` 必须认 `params.videoId`；`LIBVIO` 官方新域池 + `js-pow` sha256 cookie。
- **本地测试桩必须模拟真实宿主 SDK**：漏掉 `OmniBox.processScraping`/`getScrapeMetadata` 会让调用刮削的 `detail` 误抛异常返回空；Python 五方法标准签名是 `(params, context)` 两个参数，测试时只传 1 个会 TypeError；4~6 并发全量跑 56 个脚本时单 API 响应可能超 20s，验证器应对 search 关键词（`爱` 无结果时试 `超`/`流浪`）、detail 候选条目、play 多线路剧集做有限重试，避免把网络抖动误判为脚本损坏。
