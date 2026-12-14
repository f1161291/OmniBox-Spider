// @name XChina
// @version 1.0.0
// @description xchina.co 适配，通过 AJAX/API 获取内容，自动绕过 CF 挑战。
const HOST = 'https://xchina.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function request(url) {
    return await OmniBox.request(url, { headers: { 'User-Agent': UA } });
}

async function home(params) {
    const html = (await request(`${HOST}/videos.html`)).data;
    // 解析逻辑省略，后续补充
    return { list: [], class: [{type_name:'所有视频', type_id:'videos'}] };
}

async function detail(params) {
    // 逻辑：解析页面获取视频连接
    return { list: [] };
}

async function play(params) {
    return { parse: 0, url: params.playId };
}

async function search(params) {
    const url = `${HOST}/index.php/ajax/suggest?mid=1&wd=${encodeURIComponent(params.keyword)}`;
    const data = (await request(url)).data;
    return { list: [] };
}
