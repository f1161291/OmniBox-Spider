// @name XChina
// @version 1.2.0
// @description xchina.co 适配：使用正则清洗网页内容，无需 cheerio 依赖
const HOST = 'https://xchina.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function request(url) {
    return await OmniBox.request(url, { headers: { 'User-Agent': UA } });
}

function parseCards(html) {
    const list = [];
    const regex = /<div class="item video">[\s\S]*?<a href="([^"]+)".*?title="([^"]+)".*?data-original="([^"]+)"/g;
    let match;
    while ((match = regex.exec(html)) !== null) {
        list.push({
            vod_id: match[1].split('/').pop().replace('.html', ''),
            vod_name: match[2],
            vod_pic: match[3],
            vod_remarks: 'HD'
        });
    }
    return list;
}

async function home() {
    const html = (await request(`${HOST}/videos.html`)).data;
    return { class: [{ type_name: '视频', type_id: 'videos' }], list: parseCards(html) };
}

async function detail(params) {
    const id = params.vod_id || params.id;
    const url = `${HOST}/index.php/vod/detail/id/${id}.html`;
    const html = (await request(url)).data;
    
    const m3u8Match = html.match(/https?:\/\/[^'"]+\.m3u8/);
    const playId = m3u8Match ? m3u8Match[0] : '暂无地址';
    const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/);

    return {
        list: [{
            vod_id: id,
            vod_name: titleMatch ? titleMatch[1].trim() : '未知',
            vod_play_sources: [{ name: '默认', episodes: [{ name: '正片', playId }] }],
            vod_play_url: `正片$${playId}`
        }]
    };
}

async function play(params) { return { parse: 0, url: params.playId }; }
async function search(params) {
    const data = (await request(`${HOST}/index.php/ajax/suggest?mid=1&wd=${encodeURIComponent(params.keyword)}`)).data;
    return { list: (data.list || []).map(i => ({ vod_id: i.id, vod_name: i.name, vod_pic: i.pic, vod_remarks: 'HD' })) };
}
