/* DeepSeek 娘桌宠 —— 精灵图动画引擎（预渲染缓存）+ 聊天交互 + 手动拖拽 */

(async function () {
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  const stageWrap = document.getElementById('stage-wrap');
  const chatPanel = document.getElementById('chat-panel');
  const chatBubbles = document.getElementById('chat-bubbles');
  const chatInput = document.getElementById('chat-input');
  const chatSend = document.getElementById('chat-send');
  const btnChat = document.getElementById('btn-chat');
  const btnKey = document.getElementById('btn-key');
  const btnClose = document.getElementById('btn-close');
  const btnVoice = document.getElementById('btn-voice');
  const btnMic = document.getElementById('btn-mic');
  const btnAutoLaunch = document.getElementById('btn-autolaunch');

  const conversation = [];
  let voiceEnabled = true; // 语音开关
  let audioCtx = null;     // 复用 AudioContext

  // ---------- 精灵图规格 ----------
  const CELL_W = 192;
  const CELL_H = 208;

  const ANIM = {
    idle:     { row: 0, frames: 7, fps: 7 },
    runRight: { row: 1, frames: 8, fps: 12 },
    runLeft:  { row: 2, frames: 8, fps: 12 },
    waving:   { row: 3, frames: 4, fps: 9 },
    jumping:  { row: 4, frames: 5, fps: 10 },
    failed:   { row: 5, frames: 8, fps: 8 },
    waiting:  { row: 6, frames: 6, fps: 7 },
    running:  { row: 7, frames: 6, fps: 12 },
    review:   { row: 8, frames: 6, fps: 7 },
  };

  const LOOK_ROW9 = 9;   // 方向索引 0~7
  const LOOK_ROW10 = 10; // 方向索引 8~15

  const sheet = new Image();
  sheet.src = 'assets/spritesheet.webp';

  // ---------- 状态机 ----------
  let currentAnim = 'idle';
  let animFrame = 0;
  let animTime = 0;
  let lookDirection = -1;
  let lookTimeout = null;
  let isThinking = false;

  // ---------- 高清渲染：按 devicePixelRatio 缩放 ----------
  let cssW = 0, cssH = 0, dpr = 1;
  function resize() {
    dpr = window.devicePixelRatio || 1;
    cssW = stageWrap.clientWidth;
    cssH = stageWrap.clientHeight;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    buildFrameCache(); // 尺寸变了要重建缓存
  }

  // 用 ResizeObserver 监听 stage-wrap 真实尺寸变化，避免早期布局未完成时读到错误尺寸
  if (window.ResizeObserver) {
    new ResizeObserver(() => resize()).observe(stageWrap);
  }
  window.addEventListener('resize', resize);

  // ---------- 预渲染缓存：一次性缩放好所有帧 ----------
  // 离屏 canvas，尺寸 = 目标显示尺寸
  let frameCache = {};   // key `${row}_${col}` -> canvas
  let dispW = 0, dispH = 0, dispX = 0, dispY = 0;

  function buildFrameCache() {
    if (!sheet.complete || !sheet.naturalWidth) return;
    frameCache = {};
    // 固定角色显示宽度约 210px（保持合适大小），高度按比例
    const scale = 210 / CELL_W;
    dispW = Math.round(CELL_W * scale);
    dispH = Math.round(CELL_H * scale);
    dispX = 6;  // 角色靠左
    // 角色顶部留出空间（给聊天框浮在脑袋上方），底部留给工具栏
    dispY = 44;

    // 动态把工具栏贴到角色脚底，并水平对齐角色中心
    const toolbar = document.getElementById('toolbar');
    if (toolbar) {
      toolbar.style.top = (dispY + dispH + 6) + 'px';
      toolbar.style.left = (dispX + dispW / 2) + 'px';
    }

    // 需要缓存的帧：所有动画帧 + 16 个方向帧
    const needRows = [];
    for (const k in ANIM) {
      const a = ANIM[k];
      for (let c = 0; c < a.frames; c++) needRows.push([a.row, c]);
    }
    for (let c = 0; c < 8; c++) {
      needRows.push([LOOK_ROW9, c]);
      needRows.push([LOOK_ROW10, c]);
    }

    for (const [row, col] of needRows) {
      const off = document.createElement('canvas');
      off.width = dispW;
      off.height = dispH;
      const octx = off.getContext('2d');
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(sheet, col * CELL_W, row * CELL_H, CELL_W, CELL_H, 0, 0, dispW, dispH);
      frameCache[row + '_' + col] = off;
    }
  }

  // ---------- 绘制：直接贴缓存帧，零实时缩放 ----------
  function drawFrame(row, col) {
    ctx.clearRect(0, 0, cssW, cssH);
    const off = frameCache[row + '_' + col];
    if (off) ctx.drawImage(off, dispX, dispY);
  }

  // ---------- 动画主循环 ----------
  function update(dt) {
    if (lookDirection >= 0) {
      const row = lookDirection < 8 ? LOOK_ROW9 : LOOK_ROW10;
      const col = lookDirection % 8;
      drawFrame(row, col);
      return;
    }
    const anim = ANIM[currentAnim];
    animTime += dt;
    const frameDuration = 1 / anim.fps;
    if (animTime >= frameDuration) {
      animTime -= frameDuration;
      animFrame = (animFrame + 1) % anim.frames;
    }
    drawFrame(anim.row, animFrame);
  }

  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.1); // 防止切后台后大跳帧
    lastTime = now;
    update(dt);
    requestAnimationFrame(loop);
  }

  sheet.onload = () => {
    resize();          // 用当前真实尺寸重新计算 canvas 与缓存
    buildFrameCache();
    requestAnimationFrame(loop);
    addBubble('嗨～我是 DeepSeek 娘，蓝发鲸鱼女仆！点 💬 聊天，拖动我移动，点我会互动 (๑•̀ㅂ•́)و✧', 'pet');
    // 开机自启时自动播报今日热点
    maybeAutoReport();
  };

  // ---------- 开机自启自动播报热点 ----------
  async function maybeAutoReport() {
    try {
      const r = await window.petAPI.isAutoLaunch();
      if (!r || !r.auto) return; // 非自启启动，不播报
      // 延迟几秒，等一切就绪
      await new Promise((res) => setTimeout(res, 2500));
      const res = await window.petAPI.chat([
        { role: 'user', content: '帮我搜索一下今天的热点新闻，用两三句话简单说说，要简短，直接说重点。' },
      ]);
      if (res.ok && res.reply) {
        addBubble('📰 今日热点：\n' + res.reply, 'pet');
        setAnim('waving');
        setTimeout(() => setAnim('idle'), 1600);
        if (voiceEnabled) playSpeech(res.reply);
      }
    } catch (_) {
      /* 自动播报失败不影响使用 */
    }
  }

  // ---------- 方向注视 ----------
  // 只在角色精灵图「外面」的区域触发视线跟随；
  // 鼠标在角色身上或工具栏上时不跟随。
  function setLookFromMouse(clientX, clientY) {
    // 鼠标在工具栏上：不触发视线跟随（让用户专心操作按钮）
    const toolbar = document.getElementById('toolbar');
    if (toolbar) {
      const tr = toolbar.getBoundingClientRect();
      if (clientX >= tr.left && clientX <= tr.right && clientY >= tr.top && clientY <= tr.bottom) {
        lookDirection = -1;
        return;
      }
    }
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    // 角色精灵图的显示区域（整个身体）：鼠标在身体上不注视
    const inModel = x >= dispX && x <= dispX + dispW && y >= dispY && y <= dispY + dispH;
    if (inModel) {
      lookDirection = -1;
      return;
    }
    // 以「角色头部中心」为参考点，保证上下左右四个方向范围对称
    const cx = dispX + dispW / 2;
    const cy = dispY + dispH * 0.22; // 头部大约在身高 22% 处
    const dx = x - cx;
    const dy = y - cy;
    if (Math.abs(dx) < 20 && Math.abs(dy) < 20) {
      lookDirection = -1;
      return;
    }
    let ang = Math.atan2(dx, -dy) * (180 / Math.PI);
    if (ang < 0) ang += 360;
    lookDirection = Math.round(ang / 22.5) % 16;
    if (lookTimeout) clearTimeout(lookTimeout);
    lookTimeout = setTimeout(() => { lookDirection = -1; }, 2500);
  }

  window.addEventListener('mousemove', (e) => {
    setLookFromMouse(e.clientX, e.clientY);
  });

  // ---------- 状态切换 ----------
  function setAnim(name) {
    if (currentAnim === name) return;
    currentAnim = name;
    animFrame = 0;
    animTime = 0;
  }

  function setThinking(on) {
    isThinking = on;
    if (on) setAnim('waiting');
    else setAnim('idle');
  }

  // ---------- 聊天 ----------
  function addBubble(text, kind) {
    const div = document.createElement('div');
    div.className = 'bubble ' + kind;
    div.textContent = text;
    chatBubbles.appendChild(div);
    chatBubbles.scrollTop = chatBubbles.scrollHeight;
    return div;
  }

  // 在气泡里追加精选网页链接
  function addSourcesBubble(sources) {
    if (!sources || !sources.length) return;
    const div = document.createElement('div');
    div.className = 'bubble sources';
    const title = document.createElement('div');
    title.className = 'sources-title';
    title.textContent = '🔗 精选来源（点击打开）';
    div.appendChild(title);
    sources.forEach((url, i) => {
      const a = document.createElement('a');
      a.className = 'source-link';
      a.href = url;
      // 显示序号 + 域名（短），完整 URL 放 title
      let host = url;
      try { host = new URL(url).hostname; } catch (_) {}
      a.textContent = (i + 1) + '. ' + host;
      a.title = url;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        window.open(url);
      });
      div.appendChild(a);
    });
    chatBubbles.appendChild(div);
    chatBubbles.scrollTop = chatBubbles.scrollHeight;
  }

  async function sendMessage() {
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    addBubble(text, 'user');
    conversation.push({ role: 'user', content: text });

    setThinking(true);
    const typing = addBubble('（正在想…）', 'pet');
    try {
      const res = await window.petAPI.chat(conversation.slice());
      typing.remove();
      setThinking(false);
      if (res.ok) {
        conversation.push({ role: 'assistant', content: res.reply });
        // 搜索模式下：回复气泡 + 来源链接气泡（链接一定可见）
        if (res.search && res.sources && res.sources.length) {
          addBubble(res.reply, 'pet');
          addSourcesBubble(res.sources);
        } else {
          addBubble(res.reply, 'pet');
        }
        setAnim('waving');
        setTimeout(() => setAnim('idle'), 1600);
        // 语音朗读回复（可被静音开关关闭）
        if (voiceEnabled) playSpeech(res.reply);
      } else if (res.error === 'no-key') {
        addBubble('我还没有 API Key 呢～点下面的 🔑 把 key 给我嘛 ＞﹏＜', 'error');
        setAnim('failed');
        setTimeout(() => setAnim('idle'), 1600);
      } else if (res.error === 'bad-key') {
        addBubble('这个 key 好像不对哦，要不要重新填一下？(*/ω＼*)', 'error');
        setAnim('failed');
        setTimeout(() => setAnim('idle'), 1600);
      } else {
        addBubble('呜，网络出问题了…（' + res.error + '）', 'error');
        setAnim('failed');
        setTimeout(() => setAnim('idle'), 1600);
      }
    } catch (e) {
      typing.remove();
      setThinking(false);
      addBubble('出错了：' + e.message, 'error');
      setAnim('failed');
      setTimeout(() => setAnim('idle'), 1600);
    }
  }

  chatSend.addEventListener('click', sendMessage);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendMessage();
  });

  // ---------- 语音播放 ----------
  async function playSpeech(text) {
    try {
      const res = await window.petAPI.speak(text);
      if (!res.ok || !res.audio) return;
      // base64 -> ArrayBuffer -> Web Audio 播放
      const bin = atob(res.audio);
      const buf = new ArrayBuffer(bin.length);
      const view = new Uint8Array(buf);
      for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
      const audioCtx = getAudioCtx();
      const audioBuf = await audioCtx.decodeAudioData(buf);
      const src = audioCtx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(audioCtx.destination);
      src.start();
    } catch (e) {
      console.error('语音播放失败:', e);
    }
  }

  function getAudioCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
  }

  // 语音开关
  btnVoice.addEventListener('click', () => {
    voiceEnabled = !voiceEnabled;
    btnVoice.textContent = voiceEnabled ? '🔊' : '🔇';
    btnVoice.title = voiceEnabled ? '语音开' : '语音关';
  });

  // 开机自启开关
  let autoLaunchEnabled = false;
  async function refreshAutoLaunch() {
    try {
      const r = await window.petAPI.getAutoLaunch();
      autoLaunchEnabled = !!r.enabled;
    } catch (_) {
      autoLaunchEnabled = false;
    }
    btnAutoLaunch.textContent = autoLaunchEnabled ? '🚀' : '🛰️';
    btnAutoLaunch.title = autoLaunchEnabled ? '已开启开机自启（点击关闭）' : '未开启开机自启（点击开启）';
  }
  btnAutoLaunch.addEventListener('click', async () => {
    const r = await window.petAPI.setAutoLaunch(!autoLaunchEnabled);
    if (r.ok) {
      autoLaunchEnabled = r.enabled;
      addBubble(autoLaunchEnabled ? '开机自启已开启！以后开电脑我自动出来陪你 (๑•̀ㅂ•́)و✧' : '开机自启已关闭～', 'pet');
    } else {
      addBubble('设置开机自启失败惹…（' + (r.error || '') + '）', 'error');
    }
    refreshAutoLaunch();
  });
  refreshAutoLaunch();

  // ---------- 面板显隐 ----------
  btnChat.addEventListener('click', () => {
    chatPanel.classList.toggle('hidden');
    if (!chatPanel.classList.contains('hidden')) chatInput.focus();
  });

  // ---------- 退出 ----------
  btnClose.addEventListener('click', () => {
    window.close();
  });

  // ---------- API Key 设置 ----------
  btnKey.addEventListener('click', async () => {
    const cur = await window.petAPI.hasKey();
    const hint = cur.hasKey ? '（当前已设置，输入新值会覆盖）' : '（还没有 key）';
    const key = prompt('请输入 DeepSeek API Key ' + hint, '');
    if (key === null) return;
    if (key.trim()) {
      const res = await window.petAPI.setKey(key.trim());
      addBubble(res.ok ? '收到 key 啦！(๑•̀ㅂ•́)و✧ 来跟我说话吧～' : 'key 保存失败惹…', res.ok ? 'pet' : 'error');
    }
  });

  // ---------- 手动拖拽窗口 ----------
  let dragging = false;
  let dragStart = null;
  const DRAG_THRESHOLD = 4;

  canvas.addEventListener('mousedown', (e) => {
    dragging = true;
    dragStart = { x: e.screenX, y: e.screenY, moved: false };
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging || !dragStart) return;
    const dx = e.screenX - dragStart.x;
    const dy = e.screenY - dragStart.y;
    if (!dragStart.moved && (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD)) {
      dragStart.moved = true;
    }
    if (dragStart.moved) {
      window.petAPI.moveWindow(dx, dy);
      dragStart = { x: e.screenX, y: e.screenY, moved: true };
    }
  });

  window.addEventListener('mouseup', () => {
    if (dragging && dragStart && !dragStart.moved) {
      const acts = ['waving', 'jumping'];
      const act = acts[Math.floor(Math.random() * acts.length)];
      setAnim(act);
      setTimeout(() => setAnim(isThinking ? 'waiting' : 'idle'), 1400);
    }
    dragging = false;
    dragStart = null;
  });

  // ---------- 语音识别（vosk-browser 离线） ----------
  let voskModel = null;         // 已加载的模型
  let modelLoading = null;      // 加载中的 Promise（避免重复加载）
  let recognizer = null;        // 当前识别器
  let mediaStream = null;       // 麦克风流
  let micAudioCtx = null;       // 录音用的 AudioContext
  let processor = null;         // ScriptProcessor
  let isRecording = false;

  function getVoskModel() {
    if (voskModel) return Promise.resolve(voskModel);
    if (modelLoading) return modelLoading;
    modelLoading = window.Vosk.createModel('assets/model.tar.gz')
      .then((m) => { voskModel = m; return m; })
      .finally(() => { modelLoading = null; });
    return modelLoading;
  }

  async function startRecording() {
    if (isRecording) return;
    try {
      const model = await getVoskModel();
      recognizer = new model.KaldiRecognizer(16000);

      let finalText = '';
      let partialText = '';

      recognizer.on('result', (msg) => {
        const t = (msg && msg.result && msg.result.text) || '';
        if (t) finalText += t;
        if (isRecording) chatInput.value = finalText.trim();
      });
      recognizer.on('partialresult', (msg) => {
        const p = (msg && msg.result && msg.result.partial) || '';
        partialText = p;
        if (isRecording) chatInput.value = (finalText + partialText).trim();
      });

      const audioConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1,
        sampleRate: 16000,
      };
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: audioConstraints,
      });

      // 检测麦克风是否被系统静音
      const track = mediaStream.getAudioTracks()[0];
      console.log('[mic] track label:', track.label, '| muted:', track.muted, '| enabled:', track.enabled);
      if (track.muted) {
        addBubble('麦克风好像被系统静音了，请检查 Windows 隐私设置里的「麦克风」权限 ＞﹏＜', 'error');
      }

      micAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (micAudioCtx.state === 'suspended') await micAudioCtx.resume();
      processor = micAudioCtx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        if (!isRecording) return;
        try {
          recognizer.acceptWaveform(event.inputBuffer);
        } catch (e) {
          console.error('acceptWaveform failed', e);
        }
      };
      const source = micAudioCtx.createMediaStreamSource(mediaStream);
      // 用一个增益为 0 的节点作为终点，让 ScriptProcessor 被激活但不回放声音
      const silentGain = micAudioCtx.createGain();
      silentGain.gain.value = 0;
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(micAudioCtx.destination);

      isRecording = true;
      btnMic.textContent = '🔴';
      setAnim('waiting');
    } catch (e) {
      console.error('录音启动失败:', e);
      addBubble('麦克风启动失败惹…（' + (e.message || e) + '）', 'error');
      btnMic.textContent = '🎤';
    }
  }

  function stopRecording() {
    if (!isRecording) return;
    isRecording = false;
    btnMic.textContent = '🎤';
    setAnim('idle');

    // 断开录音链路
    try {
      if (processor) processor.disconnect();
      if (micAudioCtx) micAudioCtx.close();
      if (mediaStream) mediaStream.getTracks().forEach((t) => t.stop());
    } catch (e) { /* ignore */ }
    processor = null;
    micAudioCtx = null;
    mediaStream = null;
    recognizer = null;

    // 识别结果已填进输入框，若不为空则发送
    const text = chatInput.value.trim();
    if (text) sendMessage();
  }

  // 按住说话，松开结束
  btnMic.addEventListener('mousedown', (e) => {
    e.preventDefault();
    btnMic.style.webkitAppRegion = 'no-drag';
    // 首次加载模型给个提示
    if (!voskModel) {
      addBubble('正在加载语音识别模型（首次约需几秒）…', 'pet');
    }
    startRecording();
  });

  window.addEventListener('mouseup', () => {
    if (isRecording) stopRecording();
  });

  // 防止拖拽和录音冲突：录音按钮设为 no-drag
  btnMic.style.webkitAppRegion = 'no-drag';
})();
