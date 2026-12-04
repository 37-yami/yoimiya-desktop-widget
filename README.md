# 🎆 宵宫桌面悬浮挂件 — Yoimiya Desktop Widget

### 当前版本：v1.2.1

- 右键角色或托盘 → **偏好设置**，可填写 AI 接口、模型和 Key，调整主动搭话与跨午夜免打扰时段。
- AI 回复逐句显示、逐句合成并顺序播放。未配置 GPT-SoVITS 时，可用系统中文声音朗读对应文字；系统声音不是角色克隆音色，无可用声音时保持文字回复。
- AI 形态更新为统一的圆润 Q 版透明形象；待机时以逐帧 WebP 循环眨眼和轻挥手，互动时切换五种情绪。右键 → **形象切换 → AI 形态** 查看。
- 修复重启置顶、全屏误判、隐藏后迟到回复发声、慢回复气泡消失和流式转义解析问题。
- GPT-SoVITS 仍需自行部署服务并提供参考音频；Live2D 仍为独立实验页面。

设置窗口新保存的 Key 使用 Windows `safeStorage` 加密，不会回显；空着 Key 保存会保留当前 Key。
设置页保存的连接参数优先于 `.env.local`。源码版把该文件放项目根目录，绿色包放 exe 所在目录，单文件 portable 放外层启动 exe 所在目录。

> 原神角色「宵宫」的 Q 版像素风桌面宠物，基于 Electron 构建。  
> 透明悬浮 · 语音互动 · 全屏避让 · 拖拽移动 · 绿色免安装

<p align="center">
  <img src="yoimiya-transparent.gif" alt="原形态：透明背景 GIF" height="260" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="characters/yoimiya/emotions/idle.webp" alt="AI 形态：圆润 Q 版情绪立绘" height="260" />
</p>
<p align="center">
  <sub>左：原形态（透明背景 GIF）&nbsp;&nbsp;｜&nbsp;&nbsp;右：AI 形态（圆润 Q 版，待机时眨眼、轻挥手）</sub>
</p>

---

## ✨ 功能特性

| 功能                    | 说明                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| 🪟 **透明悬浮**         | 无边框、背景完全透明，只显示角色本体                                                        |
| 🎤 **语音互动**         | 点击角色播放随机台词，5 句宵宫原声                                                          |
| 💬 **漫画气泡**         | 自适应文字长度，弹跳动画显隐，情绪变色                                                      |
| 🎭 **情绪立绘集**       | 待机 + 5 种情绪姿势随对话切换：交叉淡入、呼吸起伏、各情绪待机节奏、头顶小粒子               |
| 🔁 **形象切换**         | 右键菜单在「原形态（透明背景 GIF）」与「AI 形态（情绪立绘）」间切换，默认原形态，选择会记住 |
| 🖱️ **自由拖拽**         | 按住角色任意位置拖动，松手带惯性滑行与边界回弹，高 DPI 不失灵                               |
| 🎮 **全屏避让**         | 检测到全屏应用自动降级透明且完全不可交互，退出游戏自动恢复                                  |
| 🔔 **系统托盘**         | 隐藏后托盘图标一键恢复，可一键回到默认位置（16/32 双尺寸图标）                              |
| ⚙️ **右键菜单**         | 音效 / 全屏避让 / 置顶 / 音量滑条 / 形象切换 / AI 对话 / 和宵宫聊天 / 回到默认位置          |
| ⚡ **点击穿透**         | 透明区域不阻挡桌面图标和其他窗口                                                            |
| 💾 **设置持久化**       | 位置 / 音量 / 开关状态重启后全部恢复                                                        |
| 😴 **待机台词**         | 长时间未交互 / 整点 / 深夜触发角色自言自语                                                  |
| 🤖 **AI 对话（可选）**  | 可选接入 DeepSeek，流式回复 + 情绪/动作联动，失败自动回落本地台词                           |
| ⌨️ **聊天输入**         | 右键菜单「和宵宫聊天」打开底部输入条，打字发送，连续多轮对话会记住最近聊过的内容            |
| 🎤 **语音输入（预告）** | 尚未开放：输入条上保留了麦克风入口，点击会提示「敬请期待」；目前请使用打字输入              |
| 📦 **绿色免安装**       | 解压即用，自带启动器与文件夹内快捷方式生成脚本                                              |

---

## 📁 项目结构

```
yoimiya-desktop-widget/
├── main.js                    ← Electron 主进程（窗口 / 托盘 / 菜单 / 全屏检测 / 拖拽+惯性 / LLM/TTS 调用）
├── preload.js                 ← contextBridge 安全桥接（渲染 ↔ 主进程通信）
├── yoimiya-widget.html        ← 渲染页面（样式与结构：气泡 / 情绪立绘 / 音量滑条 / 聊天输入条）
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
├── characters/yoimiya/        ← ★ 角色包（换角色 = 换目录，渲染层零改动）
│   ├── manifest.json          ← { name, sprite, emotionSprites, lines[], voices[], bubbleStyle }
│   ├── emotions/*.webp        ← AI 形态：情绪立绘集（idle/happy/excited/shy/sad/sleepy）
│   ├── source/*.png           ← AI 形态的立绘原图与动画中间帧（不进安装包）
│   └── voices/voice1-5.mp3    ← 官方语音（小写 .mp3，asar 兼容）
├── tray-icon.png / -32.png    ← 托盘图标（16×16 + 32×32 高 DPI）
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
├── docs/poc/                  ← AI 对话 / 语音克隆的实验记录与 Live2D 实验页面
├── docs/voices/               ← 官方语音的来源与直链清单（音频不入库）
├── .env.local                 ← AI 对话接口配置（可选，自行创建）
├── build/icon.ico             ← 应用图标
└── package.json
```

> ⚠️ `node_modules/` 和 `dist/` 不在仓库中。前者通过 `npm install` 生成，后者通过 `npm run build:dir` 生成。

---

## 🚀 快速开始

### 环境要求

- [Node.js](https://nodejs.org/) 24（与 CI 一致）；也支持 20.19+ 的 20.x、22.13+ 的 22.x
- npm（随 Node.js 安装）
- Windows 10 / 11
- 可选：Python ≥ 3.10，仅下载额外语音及运行下载脚本测试时需要；日常启动挂件不需要

### 安装与启动

```bash
# 1. 克隆仓库
git clone https://github.com/37-yami/yoimiya-desktop-widget.git
cd yoimiya-desktop-widget

# 2. 安装依赖（仅首次）
npm install

# 3. 启动挂件
npm start
```

> ⚠️ 如果从 VSCode 内置终端启动失败（报 `Cannot read properties of undefined`）：  
> VSCode 终端默认设置了 `ELECTRON_RUN_AS_NODE=1`，导致 Electron 退化为纯 Node.js。  
> 解决方法：使用 Windows 命令提示符或 PowerShell，或在 VSCode 中执行 `npm run start:win`。

### 安装出错了怎么办

**如果按上面的步骤安装或启动时出了问题，可以尝试把报错信息发给 AI 来解决**（GitHub Copilot、ChatGPT、通义千问、豆包等都可以）。提问时把**完整的报错文本**贴上去，并说明"在 Windows 上安装一个 Electron 桌面挂件的依赖时出错"，通常能直接得到可执行的解决命令。

下面是一个已经有用户遇到过的例子：

**现象**：`npm install` 最后出现

```text
npm warn cleanup Failed to remove some directories [
npm warn cleanup   [Error: EPERM: operation not permitted, rmdir '...\node_modules\...'
...
npm error code 1
```

**原因**：有程序正占用着 `node_modules` 里的文件，npm 清理不掉旧目录。常见的占用者是 VSCode、正在运行的挂件，或杀毒软件的实时扫描。

**解决**：先关闭 VSCode 和正在运行的挂件（托盘图标右键 → 关闭挂件），然后在项目根目录执行：

```powershell
# PowerShell
Remove-Item -Recurse -Force node_modules
npm cache clean --force
npm install
```

```bat
:: 命令提示符（cmd）
rmdir /s /q node_modules
npm cache clean --force
npm install
```

> 开头的几行 `npm warn deprecated ...` 只是依赖包的弃用提醒，不影响使用，不用处理。

### 创建快捷方式（源码启动，免打包）

`npm install` 完成后，双击运行一次 `scripts\create-source-shortcut.cmd`：

- 在**项目根目录**生成快捷方式 **「宵宫挂件.lnk」**
- 双击它即可启动挂件——直接调用 `electron.exe`，**无需打包、无控制台窗口闪烁、不依赖任何 exe 下载**
- 删除 `node_modules` 后快捷方式失效，重新 `npm install` + 再跑一次脚本即可

### 免安装使用（普通用户推荐）

从 [Releases](https://github.com/37-yami/yoimiya-desktop-widget/releases) 下载 `YoimiyaWidget-green-vX.Y.Z.zip`，**解压到任意文件夹**后，两种启动方式任选：

| 方式                 | 操作                                                                           |
| -------------------- | ------------------------------------------------------------------------------ |
| 直接启动             | 双击文件夹内的 `run-widget.cmd` → 挂件立即出现（相对路径，文件夹搬到哪都能用） |
| 快捷方式启动（推荐） | 见下方说明                                                                     |

### 如何用快捷方式启动

1. 解压绿色包后，双击运行一次 `create-shortcut.cmd`
2. 脚本会在**同一文件夹内**生成快捷方式 **「宵宫挂件.lnk」**（带应用图标，指向本文件夹内的 `win-unpacked\YoimiyaWidget.exe`）
3. 之后**双击「宵宫挂件.lnk」**即可启动挂件 ✅

> 💡 注意事项：
>
> - 整个文件夹移动位置后，快捷方式会失效（.lnk 记录绝对路径）——重新运行一次 `create-shortcut.cmd` 即可刷新
> - 为什么不预置好 .lnk？Windows 快捷方式记录的是绝对路径，压缩包解压到别人电脑的路径不可预知，预置必定失效，故采用「相对路径启动器 + 用户侧快捷方式生成脚本」的组合

### 操作说明

| 操作                        | 效果                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------- |
| **左键点击角色**            | 随机播放语音 + 弹出对话气泡（4 秒后自动消失）                                                     |
| **按住角色拖动**            | 移动挂件到任意位置（自动限制在屏幕内，拖不丢）                                                    |
| **右键**                    | 弹出设置菜单（音效 / 全屏 / 置顶 / 音量 / 形象切换 / AI 对话 / 和宵宫聊天 / 回到默认位置 / 退出） |
| **右键 → 和宵宫聊天**       | 打开底部输入条：打字后回车发送；Esc 收起（🎤 语音输入开发中）                                     |
| **点击托盘图标**            | 恢复被隐藏的窗口                                                                                  |
| **托盘右键 → 回到默认位置** | 挂件回到屏幕右下角（挂件找不到了就用它）                                                          |

---

## 🎵 当前台词

台词与语音由角色包 `characters/yoimiya/manifest.json` 驱动（`lines[i]` 与 `voices[i]` 一一对应）：

| 索引 | 台词                                             | 音频         |
| ---- | ------------------------------------------------ | ------------ |
| 0    | 烟花易逝，人情长存！✨                           | `voice1.mp3` |
| 1    | 风好大，声音都被吹回来啦～🎆                     | `voice2.mp3` |
| 2    | 哈哈，看我搓个雪球，咻——💥                       | `voice3.mp3` |
| 3    | 『英雄形态』的宵宫姐姐登场！邪恶必散，正义必胜！ | `voice4.mp3` |
| 4    | 一起去玩吧！😆                                   | `voice5.mp3` |

---

## 🤖 AI 对话（可选）

右键菜单勾选「💬 AI 对话」后，点击角色即调用 LLM 生成符合宵宫性格的回复
（流式逐句显示 + 情绪联动气泡/动作）。点击角色失败时会自动回落本地台词与语音，
挂件本体永不依赖外部服务。想自己打字和她聊，见下方「打字和宵宫聊天」。

### 配置 `.env.local`（项目根目录）

推荐先用右键 →「偏好设置」填写接口地址、模型和 Key，保存后再勾选「AI 对话」。
也可以把仓库的 `.env.example` 复制为 `.env.local`，在本地填写；设置页保存的值优先于该文件。

```ini
DEEPSEEK_API_KEY=sk-xxxx
DEEPSEEK_MODEL=deepseek-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com
```

- 官方接口可用模型：`deepseek-flash` / `deepseek-v4-pro`；
- 使用第三方中转站时改 `DEEPSEEK_BASE_URL` 与对应模型名即可
  （例如 `https://tokenshare.net/v1` + `deepseek-v4.1-flash`）；
- 验证命令：`node scripts/test-deepseek.mjs`
- 本地部署 GPT-SoVITS 并接入挂件的步骤见 [docs/gpt-sovits-setup.md](docs/gpt-sovits-setup.md)；
  更早的试验记录与 Live2D 说明见 `docs/poc/` 目录。

### 打字和宵宫聊天

右键宵宫 → 勾选「⌨️ 和宵宫聊天」，窗口底部出现输入条（需要先开启「💬 AI 对话」）：

- **打字**：输入后回车发送。支持连续多轮，保留最近 30 分钟内最多 10 轮对话；
  点击角色（戳一戳）和主动搭话不算在对话里
- **语音输入（预告）**：输入条左侧的 🎤 目前只是功能预告入口，点击会提示「敬请期待」；现在请打字
- 输入条开着时，整点问候、待机自言自语和主动搭话都不会插进来；Esc 或再点一次菜单项收起
- 发送失败不会用本地台词敷衍：原话放回输入框，气泡里说明原因（例如模型名不对、Key 无效），
  改好偏好设置后直接重发即可
- 输入框里右键是系统的复制 / 粘贴菜单，其余位置右键仍是挂件菜单

---

## 🔧 自定义

### 修改台词

编辑角色包 `characters/yoimiya/manifest.json` 的 `lines` 数组
（`voices` 数组与之一一对应，增减条目记得同步放音频文件）：

```json
{
  "lines": ["你的台词 1", "你的台词 2"],
  "voices": ["voice1.mp3", "voice2.mp3"],
  "lineEmotions": ["happy", "excited"],
  "lineMotions": [null, "jump"]
}
```

`lineEmotions` / `lineMotions` 可选，与 `lines` 等长：前者决定说这句台词时角色的情绪姿势和气泡颜色
（`happy` / `shy` / `sad` / `excited` / `sleepy`），后者是附带的小动作（`wave` / `jump` / `laugh`，`null` 表示不指定）。

### 情绪是怎么切换的

切到 **AI 形态** 后，角色会按情绪换姿势，气泡颜色、动作和头顶小粒子同步变化。情绪有三个来源：

| 触发                                       | 情绪从哪来                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| **点击角色**                               | 这条台词自带的情绪（上表的 `lineEmotions`）。会优先挑一条与当前情绪不同的台词，所以每次点击都会变 |
| **自言自语**（长时间没操作 / 整点 / 深夜） | 内置规则表：待机时是害羞、开心、难过，整点是开心或兴奋，深夜是困倦                                |
| **开启「AI 对话」后的点击 / 主动搭话**     | 大模型根据回复内容给出                                                                            |

原形态始终显示原图，不随情绪换姿势（气泡颜色、动作、小粒子照常变化）。气泡消失 2.5 秒后角色回到待机姿势。

### 替换语音

将 MP3 / Ogg 文件放入 `characters/yoimiya/voices/`，在角色清单的 `voices` 数组填写对应文件名。
扩展名使用小写 `.mp3` / `.ogg`，文件名与清单大小写一致（打包后 asar 虚拟文件系统区分大小写）。

想要更多官方语音（早晚问候、战斗、受击等共 74 句）？来源页面与批量下载方法见 [docs/voices/2026-12-04-bwiki-voices.md](docs/voices/2026-12-04-bwiki-voices.md)。

安装 Python 3.10 或更高版本后，在项目根目录执行：

```powershell
python scripts/fetch_bwiki_voices.py --from-list docs/voices/2026-12-04-yoimiya-zh-links.txt
# 已安装 Node.js 时也可用：npm.cmd run voices:download
```

默认保存到 `.source-assets/bwiki-voices/宵宫/`。已存在且能识别的文件会跳过；失败返回非零退出码，修复网络后原命令重跑即可。脚本只用 Python 标准库，无需 pip 安装依赖。

这 74 条是**可选的本地语音素材库**，原始下载不上传仓库，也不进入安装包。
仓库保存下载与准备脚本、[来源说明](docs/voices/2026-12-04-bwiki-voices.md)、[74 条直链清单](docs/voices/2026-12-04-yoimiya-zh-links.txt)和[挂件精选台词](docs/voices/widget-voice-selection.json)。
其中 5 条虽以 `.mp3` 作为下载链接后缀，内容实际是 Ogg；脚本会按真实格式保存为 `.ogg`，不要直接改后缀冒充 MP3。

要把精选语音加入挂件，执行：

```powershell
npm.cmd run voices:prepare
# 也可直接运行：python scripts/prepare_widget_voices.py
```

脚本优先复用本地素材，缺少时仅下载精选的 18 条，不必先下载全部 74 条。完整保留适合日常弹出的短录音，
包括讲故事、金鱼、阳光、早午晚问候、烟花、宝箱和出发；跳过受击、倒下和与默认语音重复的条目。
文件保存在 `characters/yoimiya/voices/extra/`，重启挂件后自动追加为 **23 条**，原有五条保留。
早安只在 05:00–11:00、午饭只在 11:00–14:00、晚间问候只在 18:00–24:00 参与随机抽取（本机时间，结束时间不含）；
气泡按录音时长延长显示。文字与原录音对应，MP3 / Ogg 保持原格式，无需 ffmpeg 或 GPT-SoVITS。

这些是本地台词池：关闭「AI 对话」后点击角色即可体验；开启 AI 时，点击优先生成新回复，合成音色仍取决于语音服务配置。
扩展目录受 Git 忽略，但会随**本机后续构建**的程序打包。GitHub 干净检出和 CI 构建默认仍只有五条；
想恢复五条时，将 `voices/extra/manifest.json` 改名后重启即可。准备脚本不会修改基础角色清单，扩展缺失或损坏也不会阻止启动。

GPT-SoVITS 的现有可选接线和[部署指南](docs/gpt-sovits-setup.md)保留，角色音色微调留待后续进行，不是运行挂件的前提。

### 哪些文件进入仓库

| 收录   | 内容                                                                                     |
| ------ | ---------------------------------------------------------------------------------------- |
| 保留   | 程序代码、测试、构建与获取资源的脚本、README 与文档、`.env.example`                      |
| 保留   | 挂件运行所需的透明 GIF、六张情绪 WebP、图标、默认 5 条 MP3，以及已有 AI 立绘源图         |
| 仅本地 | 额外下载的 74 条语音、下载记录与参考音频（均在 `.source-assets/`）                       |
| 仅本地 | 精选扩展录音及生成清单（`characters/yoimiya/voices/extra/`）；本机构建时可带入程序       |
| 仅本地 | API Key（`.env.local`）、GPT-SoVITS 整合包与模型权重、`node_modules/`、`dist/`、快捷方式 |

AI 立绘源图保留在 Git 中供修改，但 `characters/**/source/**` 不进入安装包。

### 替换角色形象

挂件有两种形态，右键菜单「🎭 形象切换」可切换，默认原形态，选择会记住：

| 形态    | 文件                                                                                           | 说明                            |
| ------- | ---------------------------------------------------------------------------------------------- | ------------------------------- |
| 原形态  | 根目录 `yoimiya-transparent.gif`（透明背景 GIF）                                               | 始终显示这张图，不随情绪换图    |
| AI 形态 | `characters/yoimiya/emotions/` 下六张 WebP：`idle`、`happy`、`excited`、`shy`、`sad`、`sleepy` | 按情绪换姿势，`idle` 是待机动画 |

两种形态的文件路径都记录在 `characters/yoimiya/manifest.json`：`sprite` 是原形态，`emotionSprites` 是 AI 形态。

- **换原形态**：用同名文件替换 `yoimiya-transparent.gif`，或把 `sprite` 改成别的图
  （带透明通道的 WebP / APNG / GIF / SVG 均可，路径相对项目根目录）；
- **换 AI 形态**：用同名文件替换 `emotions/` 下对应的 WebP。六张需要同尺寸、透明背景、
  脚底在同一条线上，否则切换情绪时角色会跳位。六张不齐全时「AI 形态」菜单项置灰，
  挂件回落到原形态；
- 想调整角色显示大小：`yoimiya-widget.html` 里 `body.electron-mode .character-frame`
  的宽高，窗口高度在 `config.js` 的 `WIDGET_HEIGHT`（当前 160px 立绘 / 350px 窗口）；
- 改完务必跑 `npm run test:preload`，它会真实启动渲染层，确认立绘加载成功、
  情绪立绘集六张齐全且能切换；
- 完整换角色：新建 `characters/<name>/` 目录（manifest + 素材 + voices），渲染层零改动。

> 如需同步更换应用图标：用 GIF 任一帧（建议选完整姿势帧）制作多尺寸 ico（16/32/48/64/128/256）覆盖 `build/icon.ico`，重新打包后 exe / 快捷方式即为新图标。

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
| `npm run lint`            | ESLint 检查                                           |
| `npm run format`          | Prettier 格式化                                       |
| `npm run build:green`     | 构建绿色免安装包 zip（推荐分发用）                    |
| `npm run build:dir`       | 只构建 `dist/win-unpacked/` 文件夹                    |
| `npm run build`           | 构建单文件 portable exe（需 GitHub 连通）             |

---

## ❓ FAQ

### 克隆后如何运行？

```bash
git clone <仓库地址>
cd yoimiya-desktop-widget
npm install
npm start
```

### 想用老版本？

仓库仅保留 `main` 分支，历史版本可通过标签获取，例如旧版 `V1.1`：

```bash
git clone --branch V1.1 https://github.com/37-yami/yoimiya-desktop-widget.git
```

### npm install 报 EPERM / cleanup Failed to remove some directories？

有程序占用了 `node_modules` 里的文件（常见是 VSCode 或正在运行的挂件）。关掉它们，
删除 `node_modules` 后重装即可，具体命令见[「安装出错了怎么办」](#安装出错了怎么办)。
其他报错可以把完整报错贴给 AI，一般都能直接解决。

### 音频没有声音？

1. 右键菜单 → 勾选「🔊 开启音效」
2. 确认 `characters/yoimiya/voices/` 中文件名扩展名为小写 `.mp3`
3. 右键菜单 → 「🎵 音量调节」确认音量不为 0
4. 开发模式下打开开发者工具 → Console 面板查看是否有音频加载警告

### 输入条上的 🎤 麦克风能用来语音输入吗？

还不能。它目前只是语音输入的功能预告入口，点击会提示「敬请期待」；现在请打字输入。

### 全屏游戏时挂件不消失？

1. 确认右键菜单中「🎮 全屏应用时自动隐藏」已勾选
2. v1.2.1 起使用前台窗口实际边界检测，支持自动隐藏任务栏与无任务栏副屏。通过隐藏的 PowerShell/Win32 辅助进程读取，无需管理员权限；若系统策略阻止该进程，可用托盘手动隐藏。
3. v1.1.0 起只检测**挂件所在显示器**的全屏状态；若挂件在副屏而游戏全屏在主屏，挂件不会隐藏（属预期行为，把挂件拖到主屏即可）

### 挂件被拖丢了 / 找不到了？

右键托盘图标 → 「📍 回到默认位置（右下角）」，挂件立即回到主屏幕右下角。
v1.1.0 起拖拽已自动限制在屏幕工作区内，正常情况下不会再拖丢。

### 拖动挂件时松开鼠标后它还跟着光标跑？

这是 v1.0 的已知 bug，v1.1.0 已修复（拖拽期间锁定鼠标穿透 + mouseup 丢失兜底）。如仍复现请提 Issue。

### 双击 run-widget.cmd 没反应？

- 确认 zip 已**完整解压**（不要在压缩软件里直接双击运行）
- 部分杀毒软件/Defender 可能拦截未签名的 Electron 程序，请添加信任后重试

---

## 📄 版权说明

- 宵宫（Yoimiya）形象与官方语音的版权归 **miHoYo / HoYoverse 及官方 CV** 所有；
- 本项目是非商业性质的同人作品，请勿用于商业用途；
- AI 形态的立绘为 AI 绘制的同人二创，随仓库一并提供；
- Release 附带 SHA256 校验文件，避免杀软静默拦截造成无提示损坏。

---

## 📄 License

MIT（见 [LICENSE](LICENSE)）
