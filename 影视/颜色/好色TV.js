// @name 好色TV
// @version 1.2.0
// @author omnibox-spider
// @description hsex.icu 采集源：列表、搜索、详情解析、播放线路直出

const HOST = 'https://hsex.icu/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function request(url) {
    return await OmniBox.request(url, { headers: { 'User-Agent': UA } });
}

function parseCards(html) {
    const list = [];
    const $ = OmniBox.pq(html);
    $('.row .col-xs-6.col-md-3').each((i, el) => {
        const item = $(el);
        const title = item.find('h5').text().trim();
        if (!title) return;
        const style = item.find('.image').attr('style') || '';
        const picMatch = style.match(/url\(['"]?([^'"]+)['"]?\)/);
        const pic = picMatch ? picMatch[1] : '';
        const href = item.find('a').attr('href') || '';
        const id = href.split('/').pop().replace('.htm', '');
        list.push({
            vod_id: id,
            vod_name: title,
            vod_pic: pic.startsWith('http') ? pic : (HOST + pic.replace(/^\//, '')),
            vod_remarks: item.find('.duration').text().trim() || '未知'
        });
    });
    return list;
}

async function home(params) {
    const html = (await request(HOST)).data;
    return {
        class: [
            { type_name: '视频', type_id: 'list' },
            { type_name: '周榜', type_id: 'top7' },
            { type_name: '月榜', type_id: 'top' }
        ],
        list: parseCards(html)
    };
}

async function category(params) {
    const tid = params.type_id || 'list';
    const pg = params.page || 1;
    const url = tid === 'list' ? `${HOST}list-${pg}.htm` : `${HOST}${tid}_list-${pg}.htm`;
    const html = (await request(url)).data;
    return { list: parseCards(html), page: pg, pagecount: 999 };
}

async function detail(params) {
    const id = params.vod_id || params.id;
    const url = `${HOST}${id}.htm`;
    const html = (await request(url)).data;
    const $ = OmniBox.pq(html);
    const title = $('.panel-title').text().trim();
    const pic = $('.video-pic img').attr('src');
    
    let videoUrl = '';
    const m3u8Match = html.match(/videoUrl\s*=\s*['"]([^'"]+\.m3u8)['"]/);
    if (m3u8Match) videoUrl = m3u8Match[1];
    if (!videoUrl) {
        const jsMatch = html.match(/(https?:\/\/[^'"]+\.m3u8)/);
        if (jsMatch) videoUrl = jsMatch[1];
    }
    
    const playId = videoUrl || '暂无地址';
    const vod = {
        vod_id: id,
        vod_name: title,
        vod_pic: pic,
        vod_play_from: '好色TV',
        vod_play_sources: [{ name: '默认', episodes: [{ name: '正片', playId }] }],
        vod_play_url: `正片$${playId}`
    };
    return { list: [vod] };
}

async function play(params) {
    return { parse: 0, url: params.playId };
}

async function search(params) {
    const url = `${HOST}search.htm?search=${encodeURIComponent(params.keyword)}&page=${params.page || 1}`;
    const html = (await request(url)).data;
    return { list: parseCards(html) };
}
