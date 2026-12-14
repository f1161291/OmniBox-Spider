// @name 好色TV
// @version 1.2.2
// @description hsex.icu 采集源：纯净正则解析，不依赖 cheerio，规避宿主 npm 缺失
const HOST = 'https://hsex.icu/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function request(url) {
    return await OmniBox.request(url, { headers: { 'User-Agent': UA } });
}

function parseCards(html) {
    const list = [];
    // 使用正则提取 HTML 列表项，比依赖外部库更稳健
    const regex = /<div class="col-xs-6 col-md-3">[\s\S]*?<a href="([^"]+)".*?style="background-image: url\(([^)]+)\)"[\s\S]*?<h5>([^<]+)<\/h5>/g;
    let match;
    while ((match = regex.exec(html)) !== null) {
        list.push({
            vod_id: match[1].split('/').pop(),
            vod_name: match[3].trim(),
            vod_pic: match[2].replace(/['"]/g, ''),
            vod_remarks: 'HD'
        });
    }
    return list;
}

async function home() {
    const html = (await request(HOST)).data;
    return {
        class: [{ type_name: '视频', type_id: 'list' }],
        list: parseCards(html)
    };
}

async function detail(params) {
    const id = params.vod_id || params.id;
    const url = `${HOST}${id}`;
    const html = (await request(url)).data;
    
    // 正则提取标题与播放地址
    const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/) || html.match(/<title>([^<]+)<\/title>/);
    const m3u8Match = html.match(/videoUrl\s*=\s*['"]([^'"]+\.m3u8)['"]/);
    
    const playId = m3u8Match ? m3u8Match[1] : '暂无地址';
    
    return {
        list: [{
            vod_id: id,
            vod_name: titleMatch ? titleMatch[1].trim() : '未知',
            vod_play_from: '好色TV',
            vod_play_sources: [{ name: '默认', episodes: [{ name: '正片', playId }] }],
            vod_play_url: `正片$${playId}`
        }]
    };
}

async function play(params) { return { parse: 0, url: params.playId }; }
async function search(params) { return { list: [] }; }
async function category(params) { return { list: [] }; }
