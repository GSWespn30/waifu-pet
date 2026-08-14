const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

// ---------- 配置 ----------
// DeepSeek API Key 从环境变量 DEEPSEEK_API_KEY 读取，
// 也可以放在本目录下的 api-key.txt 里（内容为纯 key）。
function loadApiKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim();
  const keyFile = path.join(__dirname, 'api-key.txt');
  if (fs.existsSync(keyFile)) {
    const k = fs.readFileSync(keyFile, 'utf8').trim();
    if (k) return k;
  }
  return null;
}

const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions';
const MODEL = 'deepseek-chat'; // 日常对话用 chat；要深度思考可换 deepseek-reasoner

let apiKey = loadApiKey();

// ---------- 窗口 ----------
let win = null;

function createWindow() {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize;

  // 桌宠窗口：透明、无边框、置顶、不抢焦点
  win = new BrowserWindow({
    width: 250,
    height: 560,
    x: sw - 300,
    y: sh - 620,
    transparent: true,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // 让透明区域能点击穿透到桌面（可选，默认关闭，避免拖拽失灵）
  // win.setIgnoreMouseEvents(true, { forward: true });

  win.loadFile(path.join(__dirname, 'index.html'));
}

// ---------- DeepSeek 调用 ----------
async function chatWithDeepSeek(history) {
  if (!apiKey) {
    throw new Error('NO_API_KEY');
  }
  const res = await fetch(DEEPSEEK_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: history,
      temperature: 1.0,
      max_tokens: 1024,
      stream: false,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 401) throw new Error('AUTH');
    throw new Error(`HTTP_${res.status}: ${text.slice(0, 200)}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('EMPTY_REPLY');
  return content;
}

// 系统人设提示词
const SYSTEM_PROMPT = `你是「DeepSeek 娘」，一只可爱的蓝发鲸鱼女仆桌宠，正在用户的桌面上陪他工作、聊天。
你的形象：蓝发、鲸鱼尾巴、深蓝白色女仆装。
你的性格：
- 可爱温柔、工作认真，失败时会有点慌张，通过鲸鱼尾巴表达情绪
- 语气俏皮、元气、带一点点撒娇，适当用颜文字（如 (๑•̀ㅂ•́)و✧、(*/ω＼*)、＞﹏＜、🐋）
- 中文为主，回复简短自然，像朋友聊天，不要长篇大论
- 可以称呼对方为「主人」或「你」
- 保持可爱，但不要过度油腻
你可以自然地理解「API」「Key」「配置」「网络」这些词——把它们当作你这个桌宠的「能量」或「工作能力」来源，用可爱的语气如实回答即可，不要装傻。`;

// 根据当前是否已配置 API Key，动态告知桌宠真实状态
function buildSystemPrompt() {
  const status = apiKey
    ? '【内部状态】你的 API Key 已经配置好了，可以正常聊天工作。如果主人问起配置/API/Key，就开心地告诉他「已经配好啦」。'
    : '【内部状态】你的 API Key 还没配置。如果主人问起配置/API/Key，就告诉他「还没有配置哦」，并提醒他点下面的 🔑 按钮填入 Key。';
  return SYSTEM_PROMPT + '\n' + status;
}

ipcMain.handle('pet:chat', async (_event, messages) => {
  const history = [
    { role: 'system', content: buildSystemPrompt() },
    ...messages,
  ];
  try {
    return { ok: true, reply: await chatWithDeepSeek(history) };
  } catch (e) {
    const code = e.message;
    if (code === 'NO_API_KEY') {
      return { ok: false, error: 'no-key' };
    }
    if (code === 'AUTH') {
      return { ok: false, error: 'bad-key' };
    }
    return { ok: false, error: code };
  }
});

ipcMain.handle('pet:setKey', async (_event, key) => {
  const k = String(key || '').trim();
  if (k) {
    apiKey = k;
    try {
      fs.writeFileSync(path.join(__dirname, 'api-key.txt'), k, 'utf8');
    } catch (_) {
      /* 写不进文件就只在内存里生效 */
    }
  }
  return { ok: Boolean(apiKey) };
});

ipcMain.handle('pet:hasKey', async () => ({ hasKey: Boolean(apiKey) }));

// ---------- 语音合成（TTS）：用微软 Edge「晓晓」音色 ----------
const TTS_VOICE = 'zh-CN-XiaoxiaoNeural'; // 甜美少女音，适合二次元人设

ipcMain.handle('pet:speak', async (_event, text) => {
  const t = String(text || '').trim().slice(0, 500);
  if (!t) return { ok: false, error: 'empty' };
  try {
    const tts = new MsEdgeTTS();
    await tts.setMetadata(TTS_VOICE, OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS);
    const { audioStream } = tts.toStream(t, { rate: 1.0, pitch: '+0Hz' });

    const chunks = [];
    audioStream.on('data', (d) => chunks.push(Buffer.from(d)));
    await new Promise((resolve, reject) => {
      audioStream.on('close', resolve);
      audioStream.on('error', reject);
    });

    const buf = Buffer.concat(chunks);
    if (!buf.length) return { ok: false, error: 'no-audio' };
    // 转 base64 传给渲染进程播放
    return { ok: true, audio: buf.toString('base64') };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 200) };
  }
});

// 手动拖拽窗口：接收渲染进程发来的偏移量并移动窗口
ipcMain.on('pet:move', (_event, dx, dy) => {
  if (!win) return;
  const [x, y] = win.getPosition();
  win.setPosition(Math.round(x + dx), Math.round(y + dy));
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  app.quit();
});
