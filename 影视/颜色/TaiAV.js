// @name TaiAV
// @version 1.2.0
// @description taiav.com 采集源：补全 API 搜索与详情解析逻辑
const HOST = 'https://taiav.com';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1.1 Mobile/15E148 Safari/604.1';

async function request(url) {
    return await OmniBox.request(url, { headers: { 'User-Agent': UA } });
}

async function home() {
    const data = (await request(`${HOST}/api/getcontents?page=1&size=20&tip=category&class=国产AV`)).data;
    return {
        class: [{ type_name: '国产AV', type_id: '国产AV' }],
        list: data.map(i => ({
            vod_id: i._id.toString(),
            vod_name: i.originalname,
            vod_pic: `${HOST}${i.poster2.url}`,
            vod_remarks: 'HD'
        }))
    };
}

async function detail(params) {
    const id = params.vod_id || params.id;
    const data = (await request(`${HOST}/api/getmovie?type=1280&id=${id}`)).data;
    const m3u8 = data.m3u8.startsWith('http') ? data.m3u8 : `${HOST}${data.m3u8}`;
    return {
        list: [{
            vod_id: id,
            vod_name: data.originalname,
            vod_pic: `${HOST}${data.poster2.url}`,
            vod_play_sources: [{ name: '默认', episodes: [{ name: '正片', playId: m3u8 }] }],
            vod_play_url: `正片$${m3u8}`
        }]
    };
}

async function play(params) { return { parse: 0, url: params.playId }; }
async function search(params) {
    const data = (await request(`${HOST}/api/getcontents?page=${params.page || 1}&size=20&q=${encodeURIComponent(params.keyword)}`)).data;
    return {
        list: data.map(i => ({
            vod_id: i._id.toString(),
            vod_name: i.originalname,
            vod_pic: `${HOST}${i.poster2.url}`,
            vod_remarks: 'HD'
        }))
    };
}
