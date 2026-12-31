# 待修复脚本目录

截至 2026-12-31：
- 原 56 个异常采集脚本中，已修复并通过五方法与拉流验证的 **28 个**脚本已移回 `影视/采集/`；
- 确认关站 / 官方关闭接口 / 域名出售停采的 **6 个**脚本（`泰剧网.js`、`飘零资源.js`、`卧龙.js`、`卧龙资源.js`、`细胞资源.js`、`四万影视.js`）已直接删除；
- 剩余 **22 个**因上游改版、接口损坏或地区/CF 拦截等原因暂无法修复，保留在本目录。

| 文件 | 不可修复原因 |
|---|---|
| `HDmoli.js` | 原站 `www.hdmoli.me` 失效；`hdmoli.cc` 现为 Z-Blog 网址导航博客（非片源站，无在线播放线路），故未移回。 |
| `Telegram视频聚合.js` | 上游 `t.me` 与 `cdn*.telesco.pe` 在国内直连超时不可达，无法稳定拉取公开频道与播放地址。 |
| `乌云影视.js` | `wooyun.tv` 国内直连重置，海外可通但核心接口 `/movie/category/menu` 返回 403，且无可用镜像域。 |
| `乐兔.js` | 源站 `www.qqys01.com`（千千影视）全球 DNS 失效（NXDOMAIN），未找到同源新域。 |
| `修罗影视.js` | 站点首页可开但详情页 `/detail/?<id>.html` 固定返回 3 字节空响应、搜索无结果，源站后端异常。 |
| `创享影视聚合.js` | 接口域 `ys.cxkjg.cn` 等持续返回 HTTP 512「套餐异常」（主机套餐被停用），无同源替代域。 |
| `华视影院.py` | `huavod.com` 对当前出口返回 Cloudflare 1020 地区硬封，`curl_cffi` TLS 指纹伪装亦 403；`.net`/`.cc` 同为 CF 拦截。 |
| `哇哇影视.js` | 签名配置仓库 Gitee `aycapp/openapi` 已被删除，内置 Gitee token 已注销（401），RSA 私钥无法重建。 |
| `唐人街影院.js` | 旧域 `trvod.com` 国内直连超时且接口返回 `closed`；新域 `trjvod.com` 播放页 `/index.php/vod/play/...` 触发 CF 挑战，无浏览器环境无法稳定取流。 |
| `影猫仓库.js` | 主域 `ymck.pro` 与候选 API 域均 DNS 失效或接口不可用。 |
| `旺旺资源.js` | `api.wwzy.tv` 国内连接重置；海外访问已变为「天涯影视资源」网页，无苹果CMS JSON 接口返回。 |
| `枫叶.js` | 主域 `budaichuchen.net` DNS 失效，备选域名返回错误页。 |
| `枫叶4K.js` | 主域 `cd-zj.com` 拒绝连接（ECONNREFUSED），备选域返回错误页。 |
| `永乐视频.js` | 源站 `ylys.tv`/`ylys.cc` 持续返回 523/超时，源站宕机。 |
| `猫眼资源.js` | `api.maoyanapi.top` 国内连接超时，海外访问接口返回 ThinkPHP `System Error`，接口已损坏。 |
| `电影人生.js` | 首页可开但静态推荐列表解析为 0，站点结构/数据源已变更。 |
| `百万资源.js` | `api.bwzyz.com` 国内外均无法连接源站（拒绝连接/不可达）。 |
| `耐视点播.js` | 原域 `nsvod.me` 国内连接重置；导航链最终指向外部站点跳转页，原播放源接口已不可用。 |
| `艾旦影视.js` | 默认中转域过期，直连源站 `lovedan.net` 遇 Cloudflare 403 拦截，无可用直连接口域。 |
| `茅台资源.js` | 已写入多 API 域池（`mtzy5.com` 等）并修好首页/分类/详情/播放（实测 m3u8 200），但官方上游禁用关键词搜索（API 返回 `code 1002 Current API forbids keyword search`，网页搜索返回 0 字节），未满足五方法全通过而暂不任回。 |
| `莫小影.js` | 源站 `www.qqys01.com` 全球 DNS 失效（NXDOMAIN），未找到同源新域。 |
| `这片海.js` | 源站 `zhepianhai.com` DNS 解析失败，无可用新域。 |
