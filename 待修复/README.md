# 待修复脚本目录

本目录存放实测无法正常获取数据的采集脚本（2026-12-31 真网直连测试，原位于 `影视/采集/`）。
文件内容保持原样移动，未做代码改动；修复验证通过后可移回原目录。

## 一、源站关停 / 域名失效 / 接口关闭（16 个，换网络也打不开）

| 文件 | 失败原因 |
|---|---|
| `LIBVIO.js` | 官方公告「域名暂时停止使用」，池内 4 个域名均挂出暂停通知 |
| `泰剧网.js` | zh.taijuwang.com 挂出「THE END - 关站公告」，站点已关停 |
| `乐兔.js` | www.qqys01.com 域名解析失败（ENOTFOUND） |
| `莫小影.js` | www.qqys01.com 域名解析失败（ENOTFOUND） |
| `这片海.js` | zhepianhai.com 域名解析失败 |
| `souavZY.js` | api.souavzyw.net 域名解析失败 |
| `枫叶.js` | 主域 budaichuchen.net DNS 失效，备选域返回 error |
| `枫叶4K.js` | www.cd-zj.com 拒绝连接（ECONNREFUSED），备选域返回 error |
| `影猫仓库.js` | 主域 www.ymck.pro 及候选域名 DNS 全部失效 |
| `百万资源.js` | api.bwzyz.com 拒绝连接（ECONNREFUSED） |
| `--AIvin-.js` | 源 API lbapiby.com 返回 502 Bad Gateway |
| `爱奇艺资源站.js` | 默认 iqiyizyapi.com 超时，备选 iqiyizy.cc 返回 502 |
| `创享影视聚合.js` | 接口 ys.cxkjg.cn 持续返回 HTTP 512 |
| `剧圈圈.js` | www.jqqzx.cc 全站返回 HTTP 404 |
| `蛋蛋鱼.js` | www.dandanyu.fun 全站返回 HTTP 404，备选域 DNS 失效 |
| `飘零资源.js` | p2100.net 接口直接返回 closed（已关闭） |

## 二、默认中转域或写死域名失效，但直连后端仍可访问（4 个）

| 文件 | 失败原因 |
|---|---|
| `百度云zy.js` | 默认中转代理 pz.168188.dpdns.org 域名过期（直连 api.apibdzy.com 正常） |
| `豪华资源.js` | 默认中转代理 pz.168188.dpdns.org 域名过期（直连 hhzyapi.com 正常） |
| `艾旦影视.js` | 默认中转代理 pz.168188.dpdns.org 域名过期，直连源遇 CF 403 |
| `HDmoli.js` | 写死 www.hdmoli.me 解析失败（不带 www 的 hdmoli.me / hdmoli.cc 可用） |

## 三、反爬盾 / WAF 拦截 / 接口格式变更（12 个）

| 文件 | 失败原因 |
|---|---|
| `NO视频.js` | novipnoad.net 返回 Cloudflare 403 人机验证页 |
| `片库.js` | pianku.pro / pianku.info 返回 Cloudflare 403 人机验证页 |
| `低端影视.py` | ddys.io 返回 HTTP 403 拦截 |
| `华视影院.py` | huavod.com 返回 HTTP 403 拦截 |
| `卧龙.js` | 源站返回 JS 跳转盾验证页，无法解析列表 |
| `卧龙资源.js` | 接口返回 JS 跳转盾验证页，JSON 解析失败 |
| `细胞资源.js` | 接口返回 JS/HTML 盾挑战页而非 JSON（与艾旦影视同名 @name） |
| `四万影视.js` | 接口返回 HTML 盾挑战页而非 JSON |
| `大地资源.js` | dadiapi.com/feifei 返回 XML RSS 格式，脚本按 JSON 解析失败 |
| `优优资源.js` | 接口返回 HTML 页面而非 JSON |
| `修罗影视.js` | 源站仅返回 3 字节空响应 |
| `哇哇影视.js` | 内置接口配置失效（Invalid URL / 签名 401） |

## 四、国内出口直连连接重置 / 超时（21 个，海外或代理环境部分可能可通）

| 文件 | 失败原因 |
|---|---|
| `iKun资源.js` | ikunzyapi.com 连接被重置（ECONNRESET） |
| `乐播资源.js` | 接口连接超时/被重置 |
| `新浪资源.js` | api.xinlangapi.com 连接被重置/超时 |
| `旺旺资源.js` | api.wwzy.tv 连接被重置/超时 |
| `暴风资源.js` | bfzyapi.com 连接被重置（ECONNRESET） |
| `极速资源.js` | jszyapi.com 连接被重置/超时 |
| `电影天堂.js` | caiji.dyttzyapi.com 连接被重置/超时 |
| `猫眼资源.js` | api.maoyanapi.top 连接超时 |
| `速播资源.js` | subocaiji.com 连接被重置/超时 |
| `量子资源.js` | cj.lzcaiji.com 连接被重置/超时 |
| `茅台资源.js` | caiji.maotaizy.cc 连接被重置/超时 |
| `精品资源.js` | jingpinx.com 连接被重置/超时 |
| `4KVM.js` | 4kvm.org 连接被重置（ECONNRESET） |
| `唐人街影院.js` | trvod.com 连接被重置（ECONNRESET） |
| `耐视点播.js` | nsvod.me 连接被重置（ECONNRESET） |
| `乌云影视.js` | wooyun.tv 探测连接被重置，API /movie/category/menu 返回 403 |
| `布布影视.js` | bubuzhuiju.com 等域名全部连接超时 |
| `布布影视2.js` | bubuyingshi.com / bbys.app 全部连接超时 |
| `永乐视频.js` | 源站探测返回 523 后超时 |
| `Telegram视频聚合.js` | t.me 直连超时不可达 |
| `4kcz.js` | 内置候选域名池全部超时或返回非本站页面 |

## 五、站点返回 200 但页面结构/跳转变更导致解析为 0（3 个）

| 文件 | 失败原因 |
|---|---|
| `星辰影院.js` | 旧域跳转新站 www.ixcyy1.com，脚本按旧模板解析出 0 条 |
| `Auete影视.js` | auete.top 返回 Redirecting 跳转壳页，静态 HTML 无影片数据 |
| `电影人生.js` | 首页 200 但推荐解析 0 条并超时 |
