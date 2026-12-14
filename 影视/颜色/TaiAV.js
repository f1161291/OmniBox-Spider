// @name TaiAV
// @version 1.1.0
// @description taiav.com 采集源：补全 API 调用、详情解析、播放链接获取

const HOST = 'https://taiav.com';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1.1 Mobile/15E148 Safari/604.1';

async function request(url) {
    return await OmniBox.request(url, { headers: { 'User-Agent': UA } });
}

async function home(params) {
    const data = (await request(`${HOST}/api/getcontents?page=1&size=20&tip=category&class=国产AV`)).data;
    const list = data.map(item => ({
        vod_id: item._id.toString(),
        vod_name: item.originalname,
        vod_pic: `${HOST}${item.poster2.url}`,
        vod_remarks: 'HD'
    }));
    return {
        class: [{ type_name: '国产AV', type_id: '国产AV' }],
        list
    };
}

async function category(params) {
    const data = (await request(`${HOST}/api/getcontents?page=${params.page || 1}&size=20&tip=category&class=${encodeURIComponent(params.type_id)}`)).data;
    const list = data.map(item => ({
        vod_id: item._id.toString(),
        vod_name: item.originalname,
        vod_pic: `${HOST}${item.poster2.url}`,
        vod_remarks: 'HD'
    }));
    return { list, page: params.page || 1, pagecount: 999 };
}

async function detail(params) {
    const id = params.vod_id || params.id;
    const data = (await request(`${HOST}/api/getmovie?type=1280&id=${id}`)).data;
    const m3u8 = data.m3u8.startsWith('http') ? data.m3u8 : `${HOST}${data.m3u8}`;
    
    const vod = {
        vod_id: id,
        vod_name: data.originalname,
        vod_pic: `${HOST}${data.poster2.url}`,
        vod_play_from: 'TaiAV',
        vod_play_sources: [{ name: '高清', episodes: [{ name: '正片', playId: m3u8 }] }],
        vod_play_url: `正片$${m3u8}`
    };
    return { list: [vod] };
}

async function play(params) {
    return { parse: 0, url: params.playId };
}

async function search(params) {
    const data = (await request(`${HOST}/api/getcontents?page=${params.page || 1}&size=20&q=${encodeURIComponent(params.keyword)}`)).data;
    const list = data.map(item => ({
        vod_id: item._id.toString(),
        vod_name: item.originalname,
        vod_pic: `${HOST}${item.poster2.url}`,
        vod_remarks: 'HD'
    }));
    return { list };
}
