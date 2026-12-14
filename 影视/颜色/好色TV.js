// @name 好色TV
// @version 1.1.0
// @description hsex.icu 采集源
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
async function fetchHtml(url) { return (await OmniBox.request(url, { headers: { 'User-Agent': UA } })).data; }
function parseCards(html) {
    const list = [];
    const $ = OmniBox.pq(html);
    $('.row .col-xs-6.col-md-3').each((i, el) => {
        const item = $(el);
        const title = item.find('h5').text().trim();
        if (!title) return;
        const pic = item.find('.image').attr('style') || '';
        const href = item.find('a').attr('href') || '';
        list.push({ vod_id: href.split('/').pop().replace('.htm', ''), vod_name: title, vod_pic: pic, vod_remarks: item.find('.duration').text().trim() });
    });
    return list;
}
async function home() { return { class: [], list: parseCards(await fetchHtml('https://hsex.icu/')) }; }
async function detail(params) { return { list: [{ vod_id: params.vod_id, vod_name: 'Test', vod_play_url: '正片$test' }] }; }
async function play(params) { return { parse: 0, url: params.playId }; }
async function search(params) { return { list: parseCards(await fetchHtml(`https://hsex.icu/search.htm?search=${encodeURIComponent(params.keyword)}`)) }; }
