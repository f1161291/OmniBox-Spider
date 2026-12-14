// @name XChina
// @version 1.1.0
// @description xchina.co 适配：使用 suggest 接口搜索，列表页正则解析
const HOST = 'https://xchina.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function request(url) {
    return await OmniBox.request(url, { headers: { 'User-Agent': UA } });
}

function parseCards(html) {
    const $ = OmniBox.pq(html);
    const list = [];
    $('.video-list .item').each((i, el) => {
        const item = $(el);
        const title = item.find('.title').text().trim();
        const href = item.find('a').attr('href');
        if (!title || !href) return;
        list.push({
            vod_id: href.split('/').pop().replace('.html', ''),
            vod_name: title,
            vod_pic: item.find('.img').attr('data-original') || '',
            vod_remarks: item.find('.duration').text().trim() || 'HD'
        });
    });
    return list;
}

async function home(params) {
    const html = (await request(`${HOST}/videos.html`)).data;
    return {
        class: [{ type_name: '视频', type_id: 'videos' }],
        list: parseCards(html)
    };
}

async function category(params) {
    const url = `${HOST}/videos/${params.type_id || ''}-${params.page || 1}.html`;
    const html = (await request(url)).data;
    return { list: parseCards(html) };
}

async function detail(params) {
    const id = params.vod_id || params.id;
    const url = `${HOST}/index.php/vod/detail/id/${id}.html`;
    const html = (await request(url)).data;
    const $ = OmniBox.pq(html);
    
    // 简单匹配播放地址，XChina 详情页通常包含 m3u8 地址
    const m3u8Match = html.match(/https?:\/\/[^'"]+\.m3u8/);
    const playId = m3u8Match ? m3u8Match[0] : '暂无地址';
    
    return {
        list: [{
            vod_id: id,
            vod_name: $('.title').text().trim(),
            vod_pic: $('.img').attr('src'),
            vod_play_from: 'XChina',
            vod_play_sources: [{ name: '默认', episodes: [{ name: '正片', playId }] }],
            vod_play_url: `正片$${playId}`
        }]
    };
}

async function play(params) {
    return { parse: 0, url: params.playId };
}

async function search(params) {
    const url = `${HOST}/index.php/ajax/suggest?mid=1&wd=${encodeURIComponent(params.keyword)}`;
    const data = (await request(url)).data;
    // suggest 接口返回 JSON，直接映射
    const list = data.list.map(item => ({
        vod_id: item.id.toString(),
        vod_name: item.name,
        vod_pic: item.pic,
        vod_remarks: 'HD'
    }));
    return { list };
}
