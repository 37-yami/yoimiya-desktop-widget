# 🎆 宵宫桌面悬浮挂件 — Yoimiya Desktop Widget

### 当前版本：v2.0.0

- 右键角色或托盘 → **偏好设置**，按「陪伴节奏 / AI 对话 / 回复声音」分组配置，调整接口、音色和免打扰时段；修改后有未保存提示。
- 本地语音支持 **5 条基础台词 + 18 条精选扩展，共 23 条**；问候按时段出现，长录音会延长气泡显示。[查看台词与语音使用指南](docs/voices/README.md)。
- 右键 → **和宵宫聊天** 可打开打字输入条，保留最近 30 分钟内最多 10 轮对话；麦克风入口目前为功能预告。
- AI 回复逐句显示、逐句合成并顺序播放。公开语音包提供 **2 种组合**，完整包提供 **12 种组合**，均支持选择与独立试听；本地语音服务可按需自动启动并显示进度。
- AI 形态更新为统一的圆润 Q 版透明形象；待机时以逐帧 WebP 循环眨眼和轻挥手，互动时切换五种情绪。右键 → **形象切换 → AI 形态** 查看。
- 微调模型的下载准备、启动和接入步骤见 [GPT-SoVITS 语音指南](docs/gpt-sovits-setup.md)；Live2D 仍为独立实验页面。

下文介绍当前 `main` 分支的功能，已发布安装包的内容请以对应版本的 [更新日志](CHANGELOG.md) 为准。

设置窗口新保存的 Key 使用 Windows `safeStorage` 加密，不会回显；空着 Key 保存会保留当前 Key。
设置页保存的连接参数优先于 `.env.local`。源码版把该文件放项目根目录，绿色包放 exe 所在目录，单文件 portable 放外层启动 exe 所在目录。

> 原神角色「宵宫」的 Q 版桌面宠物，基于 Electron 构建。
>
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
| 🎤 **语音互动**         | 5 条基础原声 + 18 条可选精选语音，共 23 条；早午晚问候按时段出现                            |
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
| 🤖 **AI 对话（可选）**  | 接入兼容接口，流式回复并联动情绪和动作；点击失败回落本地台词，打字失败保留输入并说明原因    |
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
├── docs/poc/                  ← AI 对话 / 语音克隆的实验记录与 Live2D 实验页面
├── docs/voices/               ← 台词清单、语音使用指南与来源链接
├── .env.local                 ← AI 对话接口配置（可选，自行创建）
├── build/icon.ico / icon-source.png ← 应用图标与透明源图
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

### 免安装使用（普通用户推荐）

从 [v2.0.0 发布页](https://github.com/37-yami/yoimiya-desktop-widget/releases/tag/v2.0.0) 下载 `YoimiyaWidget-green-v2.0.0.zip`，**解压到任意文件夹**后，两种启动方式任选：

| 方式                 | 操作                                                                           |
| -------------------- | ------------------------------------------------------------------------------ |
| 直接启动             | 双击文件夹内的 `run-widget.cmd` → 挂件立即出现（相对路径，文件夹搬到哪都能用） |
| 快捷方式启动（推荐） | 见下方说明                                                                     |

发布页另附 `YoimiyaWidget.exe` 单文件便携版、`YoimiyaWidget-references-v2.0.0.zip` 五段参考录音包、公开语音模型包和 `SHA256SUMS` 校验文件。AI 角色语音仍需按[部署指南](docs/gpt-sovits-setup.md)准备运行环境与模型。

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
| **左键点击角色**            | 默认随机播放本地台词；开启 AI 对话后生成回复。气泡默认 4 秒，精选长录音与打字回复停留更久         |
| **按住角色拖动**            | 移动挂件到任意位置（自动限制在屏幕内，拖不丢）                                                    |
| **右键**                    | 弹出设置菜单（音效 / 全屏 / 置顶 / 音量 / 形象切换 / AI 对话 / 和宵宫聊天 / 回到默认位置 / 退出） |
| **右键 → 和宵宫聊天**       | 打开底部输入条：打字后回车发送；Esc 收起（🎤 语音输入开发中）                                     |
| **点击托盘图标**            | 恢复被隐藏的窗口                                                                                  |
| **托盘右键 → 回到默认位置** | 挂件回到屏幕右下角（挂件找不到了就用它）                                                          |

---

## 🎵 当前台词

现有 **5 条基础台词 + 18 条精选扩展，共 23 条**，包括原有的「烟花易逝，人情长存」
「一起去玩吧」，以及新增的讲故事、金鱼、阳光、早午晚问候、点心、烟花、宝箱和出发台词。

刚克隆仓库时自带五条；准备精选扩展后增加到 23 条。已有扩展的本地构建会带上这些录音。
完整台词、扩展启用和替换方法见 [台词与语音使用指南](docs/voices/README.md)。

---

## 🤖 AI 对话（可选）

右键菜单勾选「💬 AI 对话」后，点击角色即调用 LLM 生成符合宵宫性格的回复
（流式逐句显示 + 情绪联动气泡/动作）。点击角色失败时会自动回落本地台词与语音，
挂件本体永不依赖外部服务。想自己打字和她聊，见下方「打字和宵宫聊天」。

### 配置 AI 连接

推荐先用右键 →「偏好设置」填写接口地址、模型和 Key，保存后再勾选「AI 对话」。
也可以把仓库的 `.env.example` 复制为 `.env.local`，在本地填写；设置页保存的值优先于该文件。

**本文以 DeepSeek 为例，也可更换为其他兼容 OpenAI Chat Completions 格式的 API。**
在「偏好设置 → AI 连接」中填写所用服务的接口地址、模型名称和 API Key 即可；角色语音会朗读该服务生成的回复。

```ini
DEEPSEEK_API_KEY=sk-xxxx
DEEPSEEK_MODEL=deepseek-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com
```

- 上例使用项目的默认连接配置；模型名称需与所用服务支持的名称一致。
- `.env.local` 中的 `DEEPSEEK_*` 是沿用的配置项名称，连接其他兼容服务时也使用这三个配置项。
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

## 🎙️ AI 角色语音（可选）

启用后，挂件会用宵宫微调音色朗读所接 AI 服务的实际回答（本文以 DeepSeek 为例）。固定台词仍可直接播放，不依赖语音模型。

**点击试听**：下面是 `v2ProPlus e8 + GPT long e120 + R2` 实际合成的效果，使用公开包中的模型与参考音频，未经变声处理。播放器可直接开启声音播放。

https://github.com/user-attachments/assets/9d2138d2-0728-4ff4-9fcb-ea72cc95a6ac

试听台词：「你好，我是宵宫！忙完手头的事，要不要一起去河边看看烟花？我准备了新的配方，今晚一定会很热闹。」
若当前阅读器未显示播放器，可[打开试听视频](docs/media/ai-voice-preview.mp4)。

- **公开包**：从 [GitHub Release 直接下载 `yoimiya_GPT-e120_v2ProPlus_R2.zip`](https://github.com/37-yami/yoimiya-desktop-widget/releases/download/v2.0.0/yoimiya_GPT-e120_v2ProPlus_R2.zip)（约 426 MiB）。包含两个 e120 GPT 检查点、v2ProPlus e8 和 R2 参考音频，可选 **2 组**。
- **完整包**：包含全部 **12 组**搭配及更多参考音频、试听文件，请邮件联系 [2098545718@qq.com](mailto:2098545718@qq.com) 索取下载链接。

先按[语音部署指南](docs/gpt-sovits-setup.md)安装兼容的 GPT-SoVITS 运行环境，再把公开包放进项目的 `GPT-SoVITS/` 目录，执行：

```powershell
npm.cmd run tts:prepare -- --archive "GPT-SoVITS/yoimiya_GPT-e120_v2ProPlus_R2.zip"
```

重启挂件 →「偏好设置」→「回复声音」，勾选本地微调配置，选择组合后点「启动并加载所选组合」，然后试听。
仓库内提供[五段可下载的参考 WAV](resources/voice-references/README.md)，包括 9.90 秒的 R2 完整台词。准备脚本会自动导入，可独立选择并同步配套文字和实际时长，不会改变模型组合。具体见[参考音频说明](docs/gpt-sovits-setup.md#参考音频)。
开启音效、「AI 对话」和「和宵宫聊天」后即可打字交流；本地服务会按需自动启动。
两个下载包都只提供模型与参考素材，**不包含完整运行环境**。完整包准备方法、配置说明和故障排查见[语音部署指南](docs/gpt-sovits-setup.md)。

---

## 🔧 自定义

### 修改台词与替换语音

精选语音的启用、全部 23 条台词、手动替换和更多素材下载，统一见 [台词与语音使用指南](docs/voices/README.md)。

### 情绪是怎么切换的

切到 **AI 形态** 后，角色会按情绪换姿势，气泡颜色、动作和头顶小粒子同步变化。情绪有三个来源：

| 触发                                       | 情绪从哪来                                                         |
| ------------------------------------------ | ------------------------------------------------------------------ |
| **点击角色（本地台词）**                   | 使用台词标注的情绪；在当前时段可用的台词中优先挑选不同情绪         |
| **自言自语**（长时间没操作 / 整点 / 深夜） | 内置规则表：待机时是害羞、开心、难过，整点是开心或兴奋，深夜是困倦 |
| **开启「AI 对话」后的点击 / 主动搭话**     | 大模型根据回复内容给出                                             |

原形态始终显示原图，不随情绪换姿势（气泡颜色、动作、小粒子照常变化）。气泡消失 2.5 秒后角色回到待机姿势。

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
- 完整换角色：新建 `characters/<name>/` 目录（manifest + 素材 + voices），并修改 `config.js` 的 `CHARACTER_DIR` 指向新目录；清单里的图片路径相对项目根目录填写。

> 托盘、设置页、窗口与应用图标统一使用 `build/icon-source.png` 的透明图案。更换为正方形 PNG 后，运行 `npx electron scripts/build-tray-icon.js`（Windows 若设置了 `ELECTRON_RUN_AS_NODE`，请先清除），即可生成所有 PNG 与七种尺寸的 `build/icon.ico`；重启挂件查看界面图标，重新打包后 exe / 快捷方式使用新图标。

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

## ❓ FAQ

### 想用老版本？

仓库仅保留 `main` 分支，历史版本可通过标签获取，例如旧版 `V1.1`：

```bash
git clone --branch V1.1 https://github.com/37-yami/yoimiya-desktop-widget.git
```

### npm install 报 EPERM / cleanup Failed to remove some directories？

有程序占用了 `node_modules` 里的文件（常见是 VSCode 或正在运行的挂件）。关掉它们，
删除 `node_modules` 后重装即可，具体命令见[「安装出错了怎么办」](#安装出错了怎么办)。
其他问题请在 Issue 中附上 Windows / Node.js 版本、执行的命令和完整报错，注意去掉 Key 等私人配置。

### 音频没有声音？

1. 右键菜单 → 勾选「🔊 开启音效」
2. 本地录音支持 MP3 / Ogg，确认文件名与清单一致；新增精选语音的获取和排查见[语音指南](docs/voices/README.md)
3. 右键菜单 → 「🎵 音量调节」确认音量不为 0
4. 开发模式下打开开发者工具 → Console 面板查看是否有音频加载警告

AI 生成回复的朗读另需配置 GPT-SoVITS 或开启系统声音，不使用这些预录台词替代生成内容。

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
