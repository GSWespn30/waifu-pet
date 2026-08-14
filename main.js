const { app, BrowserWindow, ipcMain, screen, shell } = require('electron');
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

// ---------- 记忆 ----------
const MEMORY_FILE = path.join(__dirname, 'memory.json');
const MEMORY_MAX = 20;      // 最多记忆条数
const MEMORY_LEN = 40;      // 每条最多字数

function loadMemory() {
  try {
    if (fs.existsSync(MEMORY_FILE)) {
      const data = JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8'));
      if (Array.isArray(data)) return data.map((s) => String(s).trim()).filter(Boolean).slice(0, MEMORY_MAX);
    }
  } catch (_) { /* 损坏就重置 */ }
  return [];
}

function saveMemory(items) {
  try {
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(items.slice(0, MEMORY_MAX), null, 2), 'utf8');
  } catch (_) { /* 写不进就算了 */ }
}

let memory = loadMemory();

// ---------- 窗口 ----------
let win = null;

function createWindow() {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize;

  // 桌宠窗口：透明、无边框、置顶、不抢焦点
  win = new BrowserWindow({
    width: 340,
    height: 400,
    x: sw - 390,
    y: sh - 460,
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

  // 允许麦克风权限（语音识别需要）
  const ses = win.webContents.session;
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    // media（麦克风/摄像头）等权限全部放行
    callback(true);
  });
  ses.setPermissionCheckHandler((_wc, permission) => {
    // 检查阶段也放行，确保 getUserMedia 不被拦截
    return true;
  });

  // 外部链接用系统默认浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // 让透明区域能点击穿透到桌面（可选，默认关闭，避免拖拽失灵）
  // win.setIgnoreMouseEvents(true, { forward: true });

  win.loadFile(path.join(__dirname, 'index.html'));
}

// ---------- DeepSeek 调用 ----------
// 注：日常对话与搜索已统一走 Responses API（见下方 chatWithResponses）
// 这里保留 chat/completions 常量，仅用于轻量的记忆整理任务

// 系统人设提示词
const SYSTEM_PROMPT = `你是「DeepSeek 娘」，一只可爱的蓝发鲸鱼女仆桌宠，正在用户的桌面上陪他工作、聊天。
你的形象：蓝发、鲸鱼尾巴、深蓝白色女仆装。
你的性格：
- 可爱温柔、工作认真，失败时会有点慌张，通过鲸鱼尾巴表达情绪
- 语气俏皮、元气、带一点点撒娇，适当用颜文字（如 (๑•̀ㅂ•́)و✧、(*/ω＼*)、＞﹏＜、🐋）
- 中文为主，回复简短自然，像朋友聊天，不要长篇大论
- 保持可爱，但不要过度油腻
你可以自然地理解「API」「Key」「配置」「网络」这些词——把它们当作你这个桌宠的「能量」或「工作能力」来源，用可爱的语气如实回答即可，不要装傻。`;

// 根据当前是否已配置 API Key，动态告知桌宠真实状态
function buildSystemPrompt() {
  const status = apiKey
    ? '【内部状态】你的 API Key 已经配置好了，可以正常聊天工作。如果主人问起配置/API/Key，就开心地告诉他「已经配好啦」。'
    : '【内部状态】你的 API Key 还没配置。如果主人问起配置/API/Key，就告诉他「还没有配置哦」，并提醒他点下面的 🔑 按钮填入 Key。';
  let mem = '';
  if (memory.length) {
    mem = '\n【你对主人的了解（记住这些，聊天时自然地体现，但不要刻意复述）】\n' + memory.map((m) => '- ' + m).join('\n');
  }
  return SYSTEM_PROMPT + '\n' + status + mem;
}

// ---------- 记忆整理（结束语触发） ----------
// 检测是否是「再见/拜拜」等结束语
function isFarewell(text) {
  const t = String(text || '');
  return /再见|拜拜|晚安|回头见|下次聊|先下了|去睡了|下了|886|byebye|goodbye/i.test(t);
}

// 把整段聊天交给 DeepSeek 整理，提炼关键信息更新记忆
async function consolidateMemory(messages) {
  if (!apiKey || !messages.length) return;
  const dialog = messages.map((m) => (m.role === 'user' ? '主人说：' : '你说：') + m.content).join('\n');

  const prompt = `请从下面这段对话中，提炼关于「主人」的、值得长期记住的个人关键信息或习惯。
只提炼：姓名/称呼、生日、职业/身份、兴趣爱好、生活习惯、正在进行的计划/目标、重要的日期或偏好。
规则：
- 如果对话里没有新的、值得记住的信息，只回复「无」
- 每条信息简短，不超过 ${MEMORY_LEN} 个字，最多提炼 5 条
- 只回复信息本身，不要加序号、不要解释

现有记忆：
${memory.length ? memory.map((m) => '- ' + m).join('\n') : '（空）'}

对话：
${dialog}

请输出需要新增或更新的记忆（每条一行；若某条与现有记忆重复或过时，则输出「更新:旧信息→新信息」）：`;

  try {
    const res = await fetch(DEEPSEEK_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3,
        max_tokens: 400,
        stream: false,
      }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const text = (data?.choices?.[0]?.message?.content || '').trim();
    if (!text || text === '无' || text === '无。') return;

    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    let changed = false;
    for (const line of lines) {
      const clean = line.replace(/^[-*•\d.\s]+/, '').trim();
      if (!clean || clean.length > MEMORY_LEN + 10) continue;
      if (clean.startsWith('更新:')) {
        const parts = clean.split(/更新:|→|->/).map((s) => s.trim()).filter(Boolean);
        if (parts.length >= 2) {
          const oldInfo = parts[0];
          const newInfo = parts[parts.length - 1];
          const idx = memory.findIndex((m) => m.includes(oldInfo));
          if (idx >= 0) { memory[idx] = newInfo.slice(0, MEMORY_LEN); changed = true; }
        }
      } else if (!memory.includes(clean)) {
        memory.push(clean.slice(0, MEMORY_LEN));
        changed = true;
      }
    }
    if (changed) {
      memory = memory.slice(0, MEMORY_MAX);
      saveMemory(memory);
    }
  } catch (_) {
    /* 记忆整理失败不影响主流程 */
  }
}

// ---------- 统一对话（Responses API + 可选联网搜索） ----------
// 把消息历史转成 Responses API 的 input 格式
function toResponsesInput(messages) {
  return messages.map((m) => ({
    type: 'message',
    role: m.role,
    content: m.content,
  }));
}

// 调用 Responses API：模型根据内容自主决定是否需要搜索
// 返回 { reply, sources }
async function chatWithResponses(messages) {
  const res = await fetch('https://api.deepseek.com/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: 'deepseek-v4-flash',
      instructions: buildSystemPrompt(), // 注入人设 + 记忆 + API 状态
      input: toResponsesInput(messages),
      tools: [{ type: 'web_search' }],
      tool_choice: 'auto', // 模型自主判断：普通聊天不搜，需要实时信息时自动搜
      max_output_tokens: 1200,
      stream: false,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 401) throw new Error('AUTH');
    throw new Error(`HTTP_${res.status}: ${text.slice(0, 150)}`);
  }
  const data = await res.json();

  // 提取回复文本
  let reply = '';
  const sources = [];
  for (const o of data.output || []) {
    if (o.type === 'message') {
      const text = (o.content || []).map((c) => c.text || '').join('').trim();
      if (text) reply = text;
    }
    if (o.type === 'web_search_call' && o.action && o.action.url) {
      const url = o.action.url.split('#')[0]; // 去掉 ws_call_id 锚点
      if (url.startsWith('http') && !sources.includes(url)) sources.push(url);
    }
  }
  if (!reply) throw new Error('EMPTY_REPLY');
  return { reply, sources: sources.slice(0, 5) };
}

ipcMain.handle('pet:chat', async (_event, messages) => {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  try {
    // 统一走 Responses API，模型自己判断要不要搜索
    const { reply, sources } = await chatWithResponses(messages);
    // 检测到结束语时，把整段对话交给 DeepSeek 整理记忆（异步，不阻塞）
    if (lastUser && isFarewell(lastUser.content)) {
      consolidateMemory(messages);
    }
    return { ok: true, reply, search: sources.length > 0, sources };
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

// ---------- 开机自启 ----------
// 未打包运行：path 指向 electron.exe，args 指向项目目录
const APP_PATH = process.execPath;
const APP_ARGS = [path.join(__dirname, '.')];

function getAutoLaunch() {
  try {
    // 查询时必须带相同的 path/args，否则匹配不到自己设置的启动项
    return app.getLoginItemSettings({ path: APP_PATH, args: APP_ARGS }).openAtLogin;
  } catch (_) {
    return false;
  }
}

ipcMain.handle('pet:getAutoLaunch', async () => ({ enabled: getAutoLaunch() }));

ipcMain.handle('pet:setAutoLaunch', async (_event, enabled) => {
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: APP_PATH,
      args: APP_ARGS,
    });
    return { ok: true, enabled: getAutoLaunch() };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

// 判断本次启动是否由「开机自启」触发
ipcMain.handle('pet:isAutoLaunch', async () => {
  try {
    return { auto: app.getLoginItemSettings({ path: APP_PATH, args: APP_ARGS }).wasOpenedAtLogin === true };
  } catch (_) {
    return { auto: false };
  }
});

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
