// @name TaiAV
// @version 1.0.0
// @description taiav.com 采集源，通过 API 获取内容，直连直播。
const HOST = 'https://taiav.com';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1.1 Mobile/15E148 Safari/604.1';

async function request(url) {
    return await OmniBox.request(url, { headers: { 'User-Agent': UA } });
}

async function home(params) {
    const data = (await request(`${HOST}/api/getcontents?page=1&size=12&tip=category&class=国产AV`)).data;
    return { list: [], class: [{type_name:'国产AV', type_id:'国产AV'}] };
}

async function detail(params) {
    // 逻辑：调用 API getmovie 获取 m3u8
    return { list: [] };
}

async function play(params) {
    return { parse: 0, url: params.playId };
}
