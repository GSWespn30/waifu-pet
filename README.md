# 二次元美少女桌宠 🎀

一个可爱的 Live2D 桌宠，悬浮在你的 Windows 桌面上，接入 DeepSeek API 后能和你聊天。

## 怎么用

### 1. 启动桌宠

**双击 `启动桌宠.bat`** 即可。

（或者打开终端，进入本目录运行 `npm start`）

启动后，屏幕右下角会出现一个二次元美少女（Shizuku 模型），带呼吸和眨眼动画。

### 2. 设置 API Key（让桌宠开口说话）

桌宠刚启动时只会说固定的话。要让她用 DeepSeek 的脑子聊天：

1. 点桌宠底部的 **🔑** 按钮
2. 在弹出的框里粘贴你的 DeepSeek API Key
3. 点确定

Key 会保存在本目录的 `api-key.txt` 里，下次启动不用重复填。

> 没有 Key？去 [platform.deepseek.com](https://platform.deepseek.com) 注册获取。

### 3. 聊天

- 点底部 **💬** 按钮，弹出聊天框
- 输入文字按回车或点「发送」
- 她会用可爱的语气回你

### 4. 退出

点底部 **✕** 按钮。

## 操作按钮说明

| 按钮 | 作用 |
|------|------|
| 💬 | 打开/关闭聊天框 |
| 🔑 | 设置 DeepSeek API Key |
| ✕ | 退出桌宠 |

## 常见问题

**Q: 双击启动后没反应？**
A: 确认已经运行过 `npm install`（依赖已装好）。如果刚 clone 下来，先打开终端到本目录执行 `npm install`。

**Q: 提示「该内存不能为 read」？**
A: 如果是在某些受限的沙箱/终端里运行，Chromium 引擎可能被拦截。请在**普通桌面环境**直接双击 `启动桌宠.bat` 运行。

**Q: 想换个形象？**
A: 当前用的是免费的 Shizuku 模型（Live2D 官方免费素材授权）。想换别的 Live2D 模型，把新模型的 `*.model.json` 和相关资源放到 `assets/` 目录，然后改 `renderer.js` 里的 `assets/shizuku.model.json` 为新文件名即可。

## 技术栈

- Electron（透明无边框置顶窗口）
- PixiJS + pixi-live2d-display（Live2D 渲染）
- DeepSeek API（聊天大脑）
