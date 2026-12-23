# 源码开发与构建

[返回首页](../README.md) · [资源与打包规则](development.md)

### 环境要求

- [Node.js](https://nodejs.org/) 24（与 CI 一致）；也支持 20.19+ 的 20.x、22.13+ 的 22.x
- npm（随 Node.js 安装）
- Windows 10 / 11
- 可选：Python ≥ 3.10，仅下载额外语音及运行下载脚本测试时需要；日常启动挂件不需要

### 安装与启动

```powershell
# 1. 克隆仓库
git clone https://github.com/37-yami/yoimiya-desktop-widget.git
cd yoimiya-desktop-widget

# 2. 安装依赖（仅首次）
npm.cmd install

# 3. 启动挂件
npm.cmd run start:win
```

> 如果启动报 `Cannot read properties of undefined`，请检查终端是否继承了 `ELECTRON_RUN_AS_NODE=1`；该变量会使 Electron 以 Node.js 模式运行。可执行 `npm.cmd run start:win` 清除后启动。
> PowerShell 若提示无法执行 `npm.ps1`，将命令中的 `npm` 换成 `npm.cmd` 即可。

### 安装出错了怎么办

**现象**：`npm install` 最后出现

```text
npm warn cleanup Failed to remove some directories [
npm warn cleanup   [Error: EPERM: operation not permitted, rmdir '...\node_modules\...'
...
npm error code 1
```

**排查**：先退出正在运行的挂件，并关闭占用项目的编辑器或终端，再重试安装。`EPERM` 可能来自文件占用或权限限制。

**解决**：先关闭 VSCode 和正在运行的挂件（托盘图标右键 → 关闭挂件），然后在项目根目录执行：

```powershell
# PowerShell
Remove-Item -Recurse -Force node_modules
npm.cmd install
```

```bat
:: 命令提示符（cmd）
rmdir /s /q node_modules
npm install
```

> 开头的几行 `npm warn deprecated ...` 只是依赖包的弃用提醒，不影响使用，不用处理。

### 创建快捷方式（源码启动，免打包）

`npm install` 完成后，双击运行一次 `scripts\create-source-shortcut.cmd`：

- 在**项目根目录**生成快捷方式 **「宵宫挂件.lnk」**
- 双击它即可启动挂件——直接调用 `electron.exe`，**无需打包、无控制台窗口闪烁、不依赖任何 exe 下载**
- 删除 `node_modules` 后快捷方式失效，重新 `npm install` + 再跑一次脚本即可

## 📁 项目结构

```
yoimiya-desktop-widget/
├── main.js                    ← Electron 主进程（窗口 / 托盘 / 菜单 / 全屏检测 / 拖拽+惯性 / LLM/TTS 调用）
├── ai-profiles.js             ← 独立 AI 连接、加密密钥和个人偏好
├── desktop.js                 ← 缩放、登录启动与接口来源校验
├── focus-timer.js             ← 专注、休息与一次性提醒
├── preload.js                 ← contextBridge 安全桥接（渲染 ↔ 主进程通信）
├── yoimiya-widget.html        ← 渲染页面（样式与结构：气泡 / 情绪立绘 / 音量滑条 / 聊天输入条）
├── sprite-layers.js           ← 双层立绘加载与失败回退
├── widget.js                  ← 渲染层逻辑（拖拽 / 气泡 / 情绪联动 / AI 回复 / 聊天输入条）
├── config.js                  ← 窗口尺寸 / 边距 / 检测阈值等全局常量
├── store.js                   ← 设置持久化（electron-store）
├── env.js                     ← 开发模式判定 / ELECTRON_RUN_AS_NODE 清理
├── character.js               ← 角色包加载（主进程读取后下发给渲染层）
├── llm.js                     ← DeepSeek 兼容客户端（SSE 流式 + JSON 三元组解析 + 流式切句）
├── preferences.js             ← 偏好设置（默认值 / 校验 / 免打扰时段）
├── speech-pipeline.js         ← AI 回复的逐句合成与播放队列
├── tts.js                     ← GPT-SoVITS api_v2 客户端（不可用时可回退系统朗读）
├── chat-history.js            ← 输入条的多轮对话历史（主进程内存，30 分钟过期）
├── yoimiya-transparent.gif     ← 原形态：透明背景 GIF（默认形象）
├── characters/yoimiya/        ← 角色包（入口由 config.js 的 CHARACTER_DIR 指定）
│   ├── manifest.json          ← { name, sprite, emotionSprites, lines[], voices[], bubbleStyle }
│   ├── emotions/*.webp        ← AI 形态：情绪立绘集（idle/happy/excited/shy/sad/sleepy）
│   ├── source/*.png           ← AI 形态的立绘原图与动画中间帧（不进安装包）
│   └── voices/               ← 5 条基础 MP3；准备后 extra/ 下另有 18 条精选录音
├── tray-icon.png / -32.png    ← 托盘图标（16×16 + 32×32 高 DPI）
├── app-icon.png               ← 设置页与窗口图标（256×256）
├── resources/voice-references/ ← 五段精选参考 WAV 与对应台词清单
├── scripts/                   ← 构建 / 启动器 / 自检脚本
│   ├── fetch_bwiki_voices.py   ← 按链接清单下载语音 / 从 WIKI 更新链接（Python 标准库）
│   ├── prepare_widget_voices.py ← 把精选的 18 条录音加入本地挂件
│   ├── check-preload.js       ← 启动自检（npm run test:preload）
│   ├── pack-green.ps1         ← 打绿色包（npm run build:green）
│   ├── fullscreen-monitor.ps1 ← 全屏避让用的辅助进程（应用运行时调用）
│   ├── run-widget.cmd         ← 绿色包启动器
│   ├── create-shortcut.cmd    ← 绿色包内生成桌面快捷方式
│   ├── create-source-shortcut.cmd ← 从源码启动的快捷方式生成器
│   ├── test-deepseek.mjs      ← AI 接口连通测试
│   ├── start-gpt-sovits.cmd   ← 启动本地 GPT-SoVITS 语音服务（需先部署整合包）
│   └── test-tts.mjs           ← 语音合成实测脚本
├── tests/                     ← node --test 单元测试
├── docs/art/                  ← 立绘素材的提示词与制作记录
├── docs/development.md        ← 开发约束、文件用途与清理说明
├── docs/voices/               ← 台词清单、语音使用指南与来源链接
├── .env.local                 ← AI 对话接口配置（可选，自行创建）
├── build/icon.ico / icon-source.png ← 应用图标与透明源图
└── package.json
```

> ⚠️ `node_modules/` 和 `dist/` 不在仓库中。前者通过 `npm ci` 生成，后者通过 `npm run build:dir` 生成。文件保留与清理规则见[开发说明](development.md)。

---

## 🏗️ 技术架构

```
┌─ main.js (主进程) ───────────────────────────────────────────┐
│  BrowserWindow  透明 / 无边框 / 置顶                          │
│  Tray           系统托盘                                      │
│  Menu           右键上下文菜单                                 │
│  screen         显示器工作区 / 前台窗口辅助进程检测全屏         │
│  setIgnoreMouseEvents  点击穿透（事件驱动 + 全屏隐藏期间锁定）     │
│  拖拽           getCursorScreenPoint 绝对坐标 + 工作区边界钳制    │
│  IPC            与渲染进程双向通信                              │
└───────────────┬─────────────────────────────────────────────┘
                │ contextBridge (preload.js)
┌───────────────▼─────────────────────────────────────────────┐
│  yoimiya-widget.html（渲染进程）                               │
│  ├─ CSS  @keyframes float  浮游呼吸动画                       │
│  ├─ CSS  @keyframes bubbleBounceIn  气泡弹跳                  │
│  ├─ CSS  pointer-events  透明区域穿透                          │
│  ├─ JS   台词随机不重复 + 音频引用池防 GC                       │
│  ├─ JS   拖拽意图判定（阈值/rAF 节流/buttons 兜底）              │
│  └─ JS   mouseenter/leave → IPC 穿透切换（按住期间锁定）        │
└─────────────────────────────────────────────────────────────┘
```

### npm 脚本

| 命令                      | 用途                                                  |
| ------------------------- | ----------------------------------------------------- |
| `npm start`               | 启动开发版                                            |
| `npm run start:win`       | 启动（强制清除 ELECTRON_RUN_AS_NODE）                 |
| `npm run dev`             | 启动 + 开发者工具                                     |
| `npm test`                | 单元测试（node --test）                               |
| `npm run test:preload`    | 启动自检（真实加载页面，检查立绘与 preload 是否正常） |
| `npm run test:voices`     | 语音下载脚本离线测试（需要 Python ≥ 3.10，不联网）    |
| `npm run voices:download` | 按公开清单获取 74 条可选语音，默认保存到本地忽略目录  |
| `npm run voices:refresh`  | 重新提取 WIKI 链接，不下载音频                        |
| `npm run voices:prepare`  | 准备精选 18 条录音，追加到本地挂件（无模型依赖）      |
| `npm run tts:prepare`     | 按所选语音包准备可用组合（公开包 2 组、完整包 12 组） |
| `npm run tts:start`       | 启动已配置的本地语音服务                              |
| `npm run tts:test`        | 预热并合成试听 WAV                                    |
| `npm run lint`            | ESLint 检查                                           |
| `npm run format`          | Prettier 格式化                                       |
| `npm run build:green`     | 构建绿色免安装包 zip（推荐分发用）                    |
| `npm run build:dir`       | 只构建 `dist/win-unpacked/` 文件夹                    |
| `npm run build`           | 构建单文件 portable exe（需 GitHub 连通）             |

---
