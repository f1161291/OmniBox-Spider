// @name Telegram频道聚合(API)
// @author 宝宝巴士
// @description Telegram 多频道聚合源（MTProto 用户登录，可读禁预览频道）：动漫/热门短剧/热门精品等分类切换；内置 Python Telethon 流服务 helper，自动拉起并做 Range 流式代理；支持首页聚合/频道翻页/搜索/详情/播放
// @version 1.0.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/Telegram频道聚合(API).js
// @dependencies axios,cheerio
/**
 * ============ Telegram 多频道聚合（MTProto API 版）OmniBox 源 ============
 * 【为什么用这个方案】
 *   Telegram 网页预览 t.me/s/{频道} 只能读"开放预览"的频道；
 *   成人/短剧/国漫类频道普遍关闭预览（实测 xoatv / txdm1800 / djufx123 预览页 0 条消息）。
 *   本源改用 Telethon（MTProto 用户登录）读取任意可访问频道，并可流式拉取视频。
 *
 * 【依赖】
 *   - Python3 + telethon（pip install telethon）
 *   - 一次登录生成 session 文件（见下方环境变量）
 *
 * 【环境变量（凭据不写入脚本）】
 *   TG_API_ID       必填，Telegram api_id
 *   TG_API_HASH     必填，Telegram api_hash
 *   TG_SESSION      必填，Telethon session 文件路径（不含 .session 后缀）
 *   TG_HELPER       helper 脚本路径（默认自动生成到临时目录）
 *   TG_PORT         helper 监听端口，默认 10086
 *   TG_PYTHON       python 解释器（默认 python3）
 *   TG_CHANNELS     频道列表，格式 名称:频道,名称:频道
 *                   默认 热门精品:xoatv,动漫:txdm1800,热门短剧:djufx123
 *
 * 【helper 接口】
 *   GET /__health                              健康检查
 *   GET /list?ch={频道}&limit=30&before={msgId} 视频消息列表
 *   GET /stream?ch={频道}&id={消息ID}            视频流（支持 Range）
 */
const axios = require('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');
const OmniBox = require('omnibox_sdk');
const runner = require('spider_runner');

const PREFIX = '[tgapi]';
const API_ID = String(process.env.TG_API_ID || '').trim();
const API_HASH = String(process.env.TG_API_HASH || '').trim();
const SESSION = String(process.env.TG_SESSION || '').trim();
const PORT = Number(process.env.TG_PORT || 10086);
const HOST = '127.0.0.1';
const PYTHON = String(process.env.TG_PYTHON || 'python3');
const HELPER = String(process.env.TG_HELPER || path.join(os.tmpdir(), 'tg_stream_server.py'));
const BASE = `http://${HOST}:${PORT}`;
const TIMEOUT = 20000;

const DEFAULT_CHANNELS = [
  ['热门精品', 'xoatv'],
  ['动漫', 'txdm1800'],
  ['热门短剧', 'djufx123'],
];
function parseChannels() {
  const raw = String(process.env.TG_CHANNELS || '').trim();
  if (!raw) return DEFAULT_CHANNELS;
  const out = [];
  for (const part of raw.split(',')) {
    const [name, ch] = part.split(':').map((x) => x.trim().replace(/^@/, ''));
    if (ch) out.push([name || ch, ch]);
  }
  return out.length ? out : DEFAULT_CHANNELS;
}
const CHANNELS = parseChannels();

const TOP_CLASSES = [
  { type_id: 'all', type_name: '全部' },
  ...CHANNELS.map(([name, ch]) => ({ type_id: `ch:${ch}`, type_name: name })),
];
function buildClassFilters() {
  const filters = {};
  filters['all'] = [];
  for (const [, ch] of CHANNELS) filters[`ch:${ch}`] = [];
  return filters;
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

function log(level, msg) { try { Promise.resolve(OmniBox.log(level, `${PREFIX} ${msg}`)).catch(() => {}); } catch (_) {} }
function text(v) { return v == null ? '' : String(v).trim(); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** helper 源码（自动落盘，便于用户环境自举） */
const HELPER_SRC = `#!/usr/bin/env python3
import asyncio, json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
API_ID = int(os.environ.get('TG_API_ID', '0'))
API_HASH = os.environ.get('TG_API_HASH', '')
SESSION = os.environ.get('TG_SESSION', '')
PORT = int(os.environ.get('TG_PORT', '10086'))
from telethon import TelegramClient
loop = asyncio.new_event_loop()
client = None
CHUNK = 512 * 1024
MEDIA_CACHE = {}
def start_loop():
    asyncio.set_event_loop(loop); loop.run_forever()
def call(coro, timeout=180):
    return asyncio.run_coroutine_threadsafe(coro, loop).result(timeout)
async def a_init():
    global client
    client = TelegramClient(SESSION, API_ID, API_HASH)
    await client.connect()
    if not await client.is_user_authorized():
        raise RuntimeError('session not authorized')
async def a_resolve(ch, mid):
    key = f'{ch}/{mid}'
    if key in MEDIA_CACHE: return MEDIA_CACHE[key]
    ent = await client.get_entity(ch)
    msgs = await client.get_messages(ent, ids=mid)
    m = msgs[0] if isinstance(msgs, list) and msgs else (None if isinstance(msgs, list) else msgs)
    if not m or not m.document: return None
    MEDIA_CACHE[key] = m
    if len(MEDIA_CACHE) > 64: MEDIA_CACHE.pop(next(iter(MEDIA_CACHE)))
    return m
async def a_list(ch, limit=30, before=None):
    ent = await client.get_entity(ch)
    msgs = await client.get_messages(ent, limit=limit, offset_id=(before or 0))
    out = []
    for m in msgs:
        if not m or not m.document: continue
        try: mime = (m.file.mime_type or '') if m.file else ''
        except Exception: mime = ''
        if 'video' not in mime: continue
        out.append({'id': m.id, 'text': (m.message or '')[:300],
                    'size': (m.file.size or 0) if m.file else 0, 'mime': mime,
                    'date': m.date.isoformat() if getattr(m, 'date', None) else '',
                    'name': (m.file.name or '') if m.file else ''})
    return out
async def a_read_range(msg, start, length):
    out = bytearray(); need = length
    async for chunk in client.iter_download(msg, offset=start, limit=need if need > 0 else None, chunk_size=CHUNK):
        if not chunk: break
        out.extend(chunk)
        if len(out) >= length: break
    return bytes(out[:length])
class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def do_GET(self):
        u = urlparse(self.path)
        if u.path == '/__health':
            self.send_response(200); self.send_header('Content-Type','text/plain')
            self.send_header('Content-Length','2'); self.end_headers(); self.wfile.write(b'ok'); return
        if u.path == '/list':
            q = parse_qs(u.query); ch = (q.get('ch') or [''])[0]
            try: limit = int((q.get('limit') or ['30'])[0])
            except ValueError: limit = 30
            try: before = int((q.get('before') or ['0'])[0])
            except ValueError: before = 0
            try: items = call(a_list(ch, limit, before), timeout=90)
            except Exception: items = []
            body = json.dumps({'items': items}, ensure_ascii=False).encode('utf-8')
            self.send_response(200); self.send_header('Content-Type','application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body))); self.end_headers()
            self.wfile.write(body); return
        if u.path != '/stream':
            self.send_response(404); self.send_header('Content-Length','0'); self.end_headers(); return
        q = parse_qs(u.query); ch = (q.get('ch') or [''])[0]
        try: mid = int((q.get('id') or ['0'])[0])
        except ValueError:
            self.send_response(400); self.send_header('Content-Length','0'); self.end_headers(); return
        try: m = call(a_resolve(ch, mid), timeout=60)
        except Exception: m = None
        if not m:
            self.send_response(404); self.send_header('Content-Length','0'); self.end_headers(); return
        size = m.file.size or 0; mime = m.file.mime_type or 'video/mp4'
        start, end = 0, size - 1; partial = False
        rng = self.headers.get('Range')
        if rng and rng.startswith('bytes='):
            try:
                s, _, e = rng[6:].partition('-')
                if s: start = int(s)
                if e: end = min(int(e), size - 1)
                partial = True
            except Exception: pass
        length = max(0, end - start + 1)
        self.send_response(206 if partial else 200)
        self.send_header('Content-Type', mime); self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(length))
        if partial: self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.end_headers()
        off = start; remaining = length
        while remaining > 0:
            take = min(CHUNK, remaining)
            try: data = call(a_read_range(m, off, take), timeout=180)
            except Exception: break
            if not data: break
            try: self.wfile.write(data)
            except Exception: break
            off += len(data); remaining -= len(data)
def main():
    if not API_ID or not API_HASH or not SESSION:
        print('missing TG_API_ID/TG_API_HASH/TG_SESSION', file=sys.stderr); return 2
    threading.Thread(target=start_loop, daemon=True).start()
    for _ in range(40):
        if loop.is_running(): break
        time.sleep(0.25)
    call(a_init(), timeout=90)
    srv = ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    print(f'tg-stream listening 0.0.0.0:{PORT}', file=sys.stderr, flush=True)
    srv.serve_forever()
if __name__ == '__main__':
    sys.exit(main() or 0)
`;

function writeHelperIfNeeded() {
  try {
    if (fs.existsSync(HELPER)) return true;
    fs.writeFileSync(HELPER, HELPER_SRC, { encoding: 'utf8', mode: 0o755 });
    log('info', `已生成 helper: ${HELPER}`);
    return true;
  } catch (e) {
    log('error', `写 helper 失败: ${e.message}`);
    return false;
  }
}

let _spawned = false;
async function ping() {
  try {
    const r = await axios.get(`${BASE}/__health`, { timeout: 2000 });
    return r.status === 200;
  } catch (_) { return false; }
}

async function ensureHelper() {
  if (await ping()) return true;
  if (!API_ID || !API_HASH || !SESSION) {
    log('error', '缺少 TG_API_ID / TG_API_HASH / TG_SESSION 环境变量');
    return false;
  }
  if (!writeHelperIfNeeded()) return false;
  if (_spawned) {
    for (let i = 0; i < 20; i++) { await sleep(300); if (await ping()) return true; }
    return false;
  }
  _spawned = true;
  try {
    const { spawn } = require('child_process');
    let logFd = null;
    try { logFd = fs.openSync(path.join(os.tmpdir(), 'tg-helper.log'), 'a'); } catch (_) {}
    const child = spawn(PYTHON, [HELPER], {
      detached: true,
      stdio: logFd != null ? ['ignore', logFd, logFd] : 'ignore',
      env: { ...process.env, TG_API_ID: API_ID, TG_API_HASH: API_HASH, TG_SESSION: SESSION, TG_PORT: String(PORT) },
    });
    child.unref();
    if (logFd != null) { try { fs.closeSync(logFd); } catch (_) {} }
    log('info', `已拉起 tg helper pid=${child.pid} port=${PORT}`);
  } catch (e) {
    log('warn', `helper 拉起失败: ${e.message}`);
  }
  for (let i = 0; i < 24; i++) { await sleep(400); if (await ping()) return true; }
  return false;
}

async function listChannel(ch, limit = 30, before = 0) {
  const ok = await ensureHelper();
  if (!ok) throw new Error('helper 未就绪');
  const q = { ch, limit: String(limit) };
  if (before) q.before = String(before);
  const r = await axios.get(`${BASE}/list`, { params: q, timeout: 60000 });
  const items = (r.data && r.data.items) || [];
  return items;
}

function toVod(channel, it) {
  const t = text(it.text).replace(/\s+/g, ' ').trim();
  const name = t || `${channel} #${it.id}`;
  return {
    vod_id: `${channel}/${it.id}`,
    vod_name: name.slice(0, 120),
    vod_pic: '',
    vod_remarks: it.size ? `${(it.size / 1048576).toFixed(1)}MB` : '',
    vod_content: t.slice(0, 500),
  };
}

/* ---------------- 五方法 ---------------- */
async function home() {
  try {
    const lists = await Promise.all(CHANNELS.map(([, ch]) =>
      listChannel(ch, 12).catch((e) => { log('warn', `频道 ${ch}: ${e.message}`); return []; })));
    const list = [];
    for (let i = 0; i < CHANNELS.length; i++) {
      for (const it of lists[i]) list.push(toVod(CHANNELS[i][1], it));
    }
    log('info', `home list=${list.length}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list };
  } catch (e) {
    log('error', `home ${e.message}`);
    return { class: TOP_CLASSES, filters: buildClassFilters(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const cid = String(p.categoryId || p.type_id || 'all').trim();
  const page = Math.max(1, Number(p.page || p.pg) || 1);
  try {
    if (cid === 'all') return home();
    if (!cid.startsWith('ch:')) return { page, pagecount: 0, total: 0, limit: 30, list: [] };
    const ch = cid.slice(3);
    const items = await listChannel(ch, 30);
    const list = items.map((it) => toVod(ch, it));
    log('info', `category ${ch} page=${page} list=${list.length}`);
    return { page, pagecount: list.length >= 30 ? page + 1 : page, total: list.length, limit: 30, list };
  } catch (e) {
    log('error', `category ${cid} ${e.message}`);
    return { page, pagecount: 0, total: 0, limit: 30, list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = String(p.keyword || p.wd || p.q || '').trim().toLowerCase();
  if (!kw) return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  try {
    const lists = await Promise.all(CHANNELS.map(([, ch]) => listChannel(ch, 30).catch(() => [])));
    const list = [];
    for (let i = 0; i < CHANNELS.length; i++) {
      for (const it of lists[i]) {
        const v = toVod(CHANNELS[i][1], it);
        if (v.vod_name.toLowerCase().includes(kw)) list.push(v);
      }
    }
    log('info', `search "${kw}" list=${list.length}`);
    return { page: 1, pagecount: 1, total: list.length, limit: list.length, list };
  } catch (e) {
    log('error', `search ${kw} ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function detail(params) {
  const p = (typeof params === 'string') ? { videoId: params } : (params || {});
  const id = String(p.videoId || p.vod_id || p.id || '').trim();
  if (!id || !id.includes('/')) return { list: [] };
  const [ch, mid] = id.split('/');
  const playId = `${id}|${ch}|${mid}`;
  return {
    list: [{
      vod_id: id,
      vod_name: `${ch} #${mid}`,
      vod_pic: '',
      vod_remarks: '',
      vod_play_from: 'Telegram',
      vod_play_url: `正片$${playId}`,
      vod_play_sources: [{ name: 'Telegram', episodes: [{ name: '正片', playId }] }],
    }],
  };
}

async function play(params) {
  const p = (typeof params === 'string') ? { playId: params } : (params || {});
  const raw = String(p.playId || p.id || '').trim();
  if (!raw) return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  try {
    const ok = await ensureHelper();
    if (!ok) throw new Error('helper 未就绪（检查 TG_API_ID/TG_API_HASH/TG_SESSION）');
    const parts = raw.split('|');
    const ch = parts[1] || parts[0].split('/')[0];
    const mid = parts[2] || parts[0].split('/')[1];
    const url = `${BASE}/stream?ch=${encodeURIComponent(ch)}&id=${encodeURIComponent(mid)}`;
    log('info', `play ${ch}/${mid} → ${url}`);
    return {
      urls: [{ name: '正片', url }], flag: 'default',
      header: {}, parse: 0, danmaku: '',
    };
  } catch (e) {
    log('error', `play ${raw} ${e.message}`);
    return { urls: [], flag: 'default', header: {}, parse: 1, danmaku: '' };
  }
}
