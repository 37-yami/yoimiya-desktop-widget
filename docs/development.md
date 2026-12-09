# 开发、文件用途与清理

[返回首页](../README.md)

## 哪些文件需要保留

| 文件或目录                                                                               | 用途                                                                             |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 根目录 `*.js`、`settings.html`、`settings.css`、`yoimiya-widget.html`                    | 主进程、沙箱桥接、两个页面及运行模块；打包清单在 `package.json` 的 `build.files` |
| `yoimiya-transparent.gif`、`characters/yoimiya/manifest.json`、`emotions/`、五条基础 MP3 | 两种形态、角色配置和默认台词；GIF 是默认形象，不是临时预览                       |
| `app-icon.png`、两张 `tray-icon*.png`、`build/icon.ico`                                  | 页面、窗口、托盘、EXE 和快捷方式图标                                             |
| `build/icon-source.png`、`characters/yoimiya/source/`                                    | 可编辑原画与动画中间帧，便于后续制作；不进入应用包                               |
| `resources/voice-references/`                                                            | 五段参考录音、配对文字和校验值，供模型准备脚本及参考录音 ZIP 使用                |
| `scripts/`、`tests/`、`.github/` 和开发配置文件                                          | 启动器、构建、离线回归、语音部署和持续集成                                       |
| `package.json`、`package-lock.json`                                                      | 运行依赖、开发依赖和可复现安装；使用 `npm ci`                                    |
| `README.md`、`CHANGELOG.md`、`LICENSE`、其余 `docs/`                                     | 使用说明、发行记录、素材来源和维护信息                                           |

安装包采用显式白名单；本地的密钥、语音部署配置、GPT-SoVITS 环境、原画、文档和测试不进入应用包。
`characters/yoimiya/voices/extra/` 是可选扩展：本地准备后打包会包含它；干净仓库的构建只有五条基础录音。

## 本机文件怎样处理

| 文件或目录                                                     | 处理方式                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `dist/`、`release/`                                            | 构建产物，可删除后重新打包；需要的可执行文件应先另存                                             |
| `node_modules/`                                                | 可通过 `npm ci` 重装；日常开发保留以便直接启动                                                   |
| `__pycache__/`、`*.pyc`、工具缓存和旧日志                      | 可删除，运行时会按需重建                                                                         |
| `.source-assets/`                                              | 下载缓存、测试用户目录和实验输出；清理前检查本地语音配置中的参考路径，原始录音可保留避免重复下载 |
| `.env.local`、`yoimiya-voice.local.json`                       | 当前连接及语音部署配置，保留在本机且不提交                                                       |
| `yoimiya-voice-runtime.local.json`                             | 语音服务启动时生成，允许在服务退出后删除                                                         |
| `GPT-SoVITS/runtime-current/`、`GPT-SoVITS/yoimiya-finetuned/` | 当前语音服务及已部署权重，使用克隆语音时必须保留                                                 |
| `GPT-SoVITS/*.zip`                                             | 原始模型包，用于重新部署；保留以免重新下载或丢失完整模型                                         |
| 本地 `.lnk`                                                    | 仅作启动入口，保留方便使用，不提交                                                               |

不要对整个工作区执行 `git clean -fdx`：它也会删除未提交的密钥、语音配置、原始模型和现用环境。
删除目录前应核对绝对路径；未接入应用的历史实验可从 Git 历史恢复。

## 运行与回归

```powershell
npm ci
npm run lint
npm test
npm run test:voices
npm run test:tts-setup
npm run test:preload
npm run build:dir
npm run test:packaged
```

Windows 启动 Electron 前需要确保当前终端没有 `ELECTRON_RUN_AS_NODE` 环境变量：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
```

`test:preload` 和 `test:packaged` 使用真实页面检查沙箱桥接、图片、录音、聊天输入和设置窗口。
打包检查还会拒绝包含本机配置、模型、实验目录或开发素材的应用包。
真实 AI 接口及语音合成另用 `scripts/test-deepseek.mjs`、`npm run tts:test` 验证，可能连接外部服务。

渲染页面保持 `contextIsolation: true` 和 `nodeIntegration: false`。两个 preload 只加载 `electron`，
本地模块和 Node 内置模块由主进程调用，数据通过 IPC 传递。更改桥接后必须跑真实页面回归。

全屏避让使用 `scripts/fullscreen-monitor.ps1` 采集前台窗口边界，主进程换算屏幕坐标并处理隐藏与恢复。
该脚本属于运行资源，不能作为开发脚本删掉。

## 2026-12-09 清理记录

- 核对主进程模块依赖、页面资源、角色清单、npm 脚本和打包白名单；保留有用途的运行资源、原画、测试和部署工具。
- 移除已被 `getSettings` 替代的音效查询 IPC，以及没有界面调用的形象切换 IPC；右键菜单的形象切换继续使用主进程内部函数。
- 移除 `docs/poc/` 内过期的 AI、TTS 实验报告和未接入应用的 Live2D 页面；开发约束整理到本文，旧文件可从 Git 历史恢复。
- 补齐日志、Python 字节码和工具缓存的忽略规则，让格式化、静态检查避开本地实验与部署文件。
- 本机清理范围为旧构建、临时实验、重复下载模型、缓存和已停用的 `GPT-SoVITS-v3lora-20250228` 环境。
  当前语音运行环境、模型包、部署权重、配置、扩展语音、原始录音缓存和源码启动快捷方式保留。
- 旧文件清理约 15 GiB；为兼容已保存的手动语音路径，另保留 `.source-assets/reference-experiment/long10-reference.wav`。
  VS Code 可能占用已打开过的 `app.asar`，这类旧包需关闭编辑器后再删除；文件被忽略，不会提交。
- 验证通过：105 项 JavaScript 测试、14 项 Python 测试、静态与格式检查、源码界面回归、含扩展录音的打包回归。
  另将纯源码复制到隔离目录，按锁文件重新安装依赖，完成测试、构建及仅含五条基础录音的打包回归。
- 自检逐条解码录音并报告具体媒体错误，避免同时解码大量录音造成偶发失败；应用播放逻辑保持原有顺序队列。
