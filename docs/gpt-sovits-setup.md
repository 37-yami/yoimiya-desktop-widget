# 宵宫微调语音：下载、部署与组合选择

[返回首页](../README.md) · [预录台词与语音](voices/README.md)

聊天输入条里的问题先发送给 DeepSeek；回复文字按句发送给 GPT-SoVITS，合成 WAV 后顺序播放。
因此输入「今天天气如何」时，朗读的是 **DeepSeek 的实际回答**，不会随机播放训练集里的句子。
实时天气需要对话服务具备相应数据能力；当前挂件没有额外接入天气查询。

## 获取模型与运行环境

| 包                                         | 获取方式                                                                                                                                | 包含内容                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 公开包 `yoimiya_GPT-e120_v2ProPlus_R2.zip` | [GitHub Release 直接下载](https://github.com/37-yami/yoimiya-desktop-widget/releases/download/v2.0.0/yoimiya_GPT-e120_v2ProPlus_R2.zip) | GPT long / sched e120、SoVITS v2ProPlus e8、R2 温暖参考音频，**2 组**组合 |
| 完整包 `yoimiya_最终包.zip`                | 邮件联系 [2098545718@qq.com](mailto:2098545718@qq.com)，索取完整模型包下载链接                                                          | 3 种 GPT × 4 种 SoVITS，**12 组**组合，以及更多参考音频和试听文件         |

公开包约 426 MiB，可以独立用于本挂件的角色语音；下载后放到项目的 `GPT-SoVITS/` 目录。
公开包无需网盘提取码；完整包仍只通过上述邮箱索取。
两个包都提供权重与参考素材，运行时还需要下述兼容环境。

公开包 SHA-256：`e91312c6b510b5f67bbf9998bf63817ecc98a557a21a25b7186a1c45a9715547`。
可用 `Get-FileHash "GPT-SoVITS/yoimiya_GPT-e120_v2ProPlus_R2.zip" -Algorithm SHA256` 核对。

使用支持 **v2ProPlus / v4 / v5turbo** 的 [GPT-SoVITS 官方运行环境](https://github.com/bilibili/GPT-SoVITS)，
默认放在 `GPT-SoVITS/runtime-current/`；也可指定已有兼容目录。
旧的 `v3lora-20250228` 服务代码只支持 v1 / v2，不能直接载入这批权重。

运行环境需要包含：

- `api_v2.py`、配套 `GPT_SoVITS/` 代码与 Python 依赖；Windows 整合包通常自带 `runtime/python.exe`。
- `GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large/` 和 `chinese-hubert-base/`。
- v2ProPlus 所需的 `pretrained_models/sv/pretrained_eres2netv2w24s4ep4.ckpt`。
- 使用完整包中的 v4 LoRA 时，还需要 `pretrained_models/gsv-v4-pretrained/s2Gv4.pth` 和 `vocoder.pth`。
- 中文发音所需的 `GPT_SoVITS/text/G2PWModel/`（含 `g2pW.onnx` 等配套文件），以及运行环境的语言识别模型和 NLTK 数据。

完整包提供 v5turbo 的模型与声码器。使用 v4 LoRA 时仍需对应底模。

## 准备公开包（2 组）

可直接点击上方链接下载，也可在项目根目录用 PowerShell 下载：

```powershell
New-Item -ItemType Directory -Force "GPT-SoVITS" | Out-Null
curl.exe -L --fail --retry 3 -o "GPT-SoVITS/yoimiya_GPT-e120_v2ProPlus_R2.zip" "https://github.com/37-yami/yoimiya-desktop-widget/releases/download/v2.0.0/yoimiya_GPT-e120_v2ProPlus_R2.zip"
```

安装 Python ≥ 3.10，在项目根目录运行（准备脚本只用标准库，无需手动解压模型包）：

```powershell
npm.cmd run tts:prepare -- --archive "GPT-SoVITS/yoimiya_GPT-e120_v2ProPlus_R2.zip"
```

将生成 `v2ProPlus + GPT long` 和 `v2ProPlus + GPT sched` 两个模型选项，默认选 long；默认参考为 R2，同时导入仓库提供的全部五段参考供切换。
运行环境在其他位置时：

```powershell
python scripts/prepare_finetuned_tts.py --archive "D:\模型\yoimiya_GPT-e120_v2ProPlus_R2.zip" --runtime "D:\GPT-SoVITS"
```

准备完成后直接进行下文的「在挂件中自动启动」。公开包不提供的模型不会出现在选择列表中。

## 准备全部 12 种组合

安装 Python ≥ 3.10 后，在项目根目录运行（准备脚本只用标准库）：

```powershell
npm.cmd run tts:prepare
# 也可明确指定完整包：
python scripts/prepare_finetuned_tts.py --archive "GPT-SoVITS/yoimiya_最终包.zip"
```

其他路径可直接指定：

```powershell
python scripts/prepare_finetuned_tts.py --archive "D:\模型\yoimiya_最终包.zip" --runtime "D:\GPT-SoVITS"
# 若 Python 不在运行环境的 runtime/python.exe 下，加 --python "D:\环境\python.exe"
```

指定完整包时，脚本从 ZIP 导入权重，去掉重复的 GPT 副本，保留 **3 × 4 = 12** 种组合：

| GPT                                | SoVITS 可选项                                                 |
| ---------------------------------- | ------------------------------------------------------------- |
| `original`：官方 `s1v3.ckpt`       | v2ProPlus e8、v4 e3 LoRA 32、v4 e3 LoRA 128、v5turbo 官方底模 |
| `long`：`yoimiya_long-e120.ckpt`   | 同上四种                                                      |
| `sched`：`yoimiya_sched-e120.ckpt` | 同上四种                                                      |

v5turbo 的 SoVITS 是官方底模，微调的是搭配的 GPT；v2ProPlus 和 v4 的 SoVITS 是包内微调结果。
默认组合为 **v2ProPlus + GPT long e120**，参考音频为 **R2 温暖聊天**。
这只是首次联调的默认配置，音色与速度以本机试听为准。

脚本生成：

- `GPT-SoVITS/yoimiya-finetuned/`：权重、参考音频和各组合的独立推理 YAML。
- 项目根目录 `yoimiya-voice.local.json`：模型组合、当前选择、参考文字与本机绝对路径。

这些文件均留在本地。脚本不改运行环境的默认 `tts_infer.yaml`，原始 ZIP 保留。
准备命令按所选压缩包生成组合列表：公开包为 2 组，完整包为 12 组；重新准备完整包即可恢复全部选项。
重新准备会把当前选择恢复为命令指定的默认组合；准备失败时不会发布新的本地配置。
未指定 `--archive` 时，脚本优先使用本地完整包；没有完整包时使用上述公开包。

## 在挂件中自动启动

准备好本地配置后，直接在挂件设置中点击「启动并加载所选组合」。服务未运行时，挂件会自动启动本地 Python 服务，
等待连接成功，再加载并预热所选组合，无需先打开启动脚本。
按钮下方持续显示检查连接、启动耗时、加载模型、预热和完成状态；失败会显示具体错误和 `yoimiya-voice-service.log` 的位置。

「试听角色声音」同样支持自动启动。启用本地微调配置与音效后，聊天回复的语音合成也会按需启动服务；
第一次可能要等模型载入，后续继续复用。挂件会关闭自己自动启动的服务；手动启动的服务由你自行关闭。

## 手动启动服务（可选）

```powershell
npm.cmd run tts:check
npm.cmd run tts:start
```

也可以双击 `scripts/start-gpt-sovits.cmd`。等到出现 `Uvicorn running on http://127.0.0.1:9880`，再进行试听。
启动命令会读取上一次成功选择的组合；服务只监听本机，终端退出后服务随之停止。
也可在项目目录执行 `npm.cmd run tts:stop` 停止已配置的本地语音服务。
`tts:check` 只检查文件和配置，实际模型载入需要启动及合成测试。

端口已占用时，启动器会明确报错。先关闭旧语音服务，再启动新的，避免请求仍然发给旧底模。
无需同时启动推理 WebUI；API 由启动脚本直接启动。

也可指定组合启动，例如：

```powershell
python scripts/start_finetuned_tts.py --preset v4:long
python scripts/start_finetuned_tts.py --preset v5turbo:sched
```

## 在挂件中选择、试听和聊天

1. 重启挂件，右键 →「偏好设置」→「回复声音」。
2. 勾选「宵宫微调音色」。准备成功后显示当前包的可用组合，公开包 2 个，完整包 12 个。
3. 选择一组，点「启动并加载所选组合」。该操作会暂停当前回复，自动启动尚未运行的服务，加载两组权重并合成一句进行预热；成功后保存选择，下次启动服务继续使用。
4. 点「试听角色声音」。它只调用语音服务，不调用 DeepSeek；失败会显示错误，不用系统声音冒充成功。
5. 保存设置，确认「开启音效」和音量正常，开启「AI 对话」及「和宵宫聊天」，打字回车。

加载过程中请等待完成再发消息。失败会尝试恢复前一组模型，且不会记录失败的选择；若恢复也失败，重启语音服务即可按上次成功配置重新加载。
单句合成默认允许等待 120 秒，设置中可调整，适合首次加载与冷启动；用户隐藏挂件、静音或发送新消息仍可取消旧回复。

取消「宵宫微调音色」后，会展开「手动服务与参考音频」，可填写服务地址、参考音频路径和文字。
参考音频路径由**服务端**读取；手动连接其他机器时，应填写那台机器上的路径。

## 参考音频

仓库的 [`resources/voice-references/`](../resources/voice-references/README.md) 提供五段可下载的 WAV、对应台词及校验清单。全部为 32 kHz 单声道 PCM，已检查实际时长：

| 选项        | 时长    | 文字                                                                                                 |
| ----------- | ------- | ---------------------------------------------------------------------------------------------------- |
| R0 平静     | 3.05 秒 | 烟花易逝，人情长存。                                                                                 |
| R1 兴奋     | 7.48 秒 | 我们来玩石头剪刀布吧！听我口令：石头，剪刀，布！好欸，我赢了！我赢了！                               |
| R2 温暖聊天 | 7.71 秒 | 要听我讲故事啊？好呀好呀，这边坐，我给你讲讲最让我自豪的、「长野原」家的故事吧！                     |
| R3 惊喜     | 7.06 秒 | 哇，你做点心的手艺很不一般啊！去祭典上摆摊的话，肯定会成为最热门的那一个吧！                         |
| R2 完整台词 | 9.90 秒 | 要听我讲故事啊？好呀好呀，这边坐，我给你讲讲最让我自豪的、「长野原」家的故事吧！是难得的正经话题哟。 |

下载或克隆完整仓库后，准备脚本会优先校验并导入这五段参考：**公开模型包的 2 个组合、完整模型包的 12 个组合都能选择全部五段**，不需要另行下载 74 条原始录音。脚本会复制 WAV 到模型部署目录，生成服务端可直接读取的路径。

可在准备时加 `--reference R1` 指定初始参考，或用 `--reference R2-full` 选择 9.90 秒版本。只有在单独复制准备脚本、没有仓库参考目录时，才回退到模型包附带的参考（公开包只有 R2，完整包有 R0–R3）。

在「偏好设置 → 回复声音」的「参考音频」下拉框中选择即可切换，立即保存并启用本地音色；对应的参考路径和文字会一起更新，下次合成使用新参考，无需重新加载模型权重。点击「试听角色声音」即可对比效果。

模型组合与参考音频分别保存：切换参考不会改变已加载的组合，切换模型也会保留当前参考。模型名称只显示模型本身，参考选项及状态摘要显示当前参考名称和从 WAV 实际读取的时长，不会沿用其他参考的时长标签。重启后继续使用上一次的选择。

角色画面上的情绪切换不等于自动切换参考音频。参考文字必须与录音内容一致，时长更长也不保证效果更好。

### 添加自己的参考 WAV

本地配置 `yoimiya-voice.local.json` 中的 `references` 是参考列表，可以追加下面这样的条目，再重启挂件选择。路径使用该机器上的真实绝对路径，文字填写录音里实际说出的完整内容：

```json
{
  "id": "my-reference",
  "name": "我的聊天参考",
  "refAudioPath": "D:\\voices\\reference.wav",
  "promptText": "这段录音中实际说出的内容。"
}
```

`id` 需唯一，只使用英文字母、数字、点、下划线或短横线。只会列出可读取的 **3–10 秒单声道 PCM WAV**，时长由文件读取，不用手填；文件缺失、格式或时长不符的条目不会进入可选列表。旧版配置仍能继续使用原参考。已有的「手动服务与参考音频」入口也保留。

## 命令行检测

服务启动后执行：

```powershell
npm.cmd run tts:test
# 使用同一配置朗读自定义内容：
node scripts/test-tts.mjs --text "你好，今天也一起去看烟花吧。"
# 逐一加载已准备的组合并各保存一句试听，结束后恢复当前组合：
npm.cmd run tts:test:matrix
```

脚本先预热两次，再保存 WAV 至 `.source-assets/tts-test/tts-preview.wav`，并打印合成耗时与录音时长。
如需手动参考配置，仍支持 `--ref`、`--prompt`、`--base` 和 `--out`。

运行代码检查：

```powershell
npm.cmd test
npm.cmd run test:tts-setup
npm.cmd run test:preload
```

### 本机验证记录（2026-12-08）

RTX 4060 Laptop 上，12 种组合均完成实际加载与同一句话合成，输出 WAV 全部通过格式检查。
对比录音和逐组结果保存在 `.source-assets/tts-matrix/`（不进入仓库），测试结束会恢复原组合。
默认 v2ProPlus + GPT long 的单独测试中，首次预热约 12.4 秒，预热后合成 4.5 秒录音用时约 3.4 秒；
不同文本、模型、显存占用和冷启动状态都会影响耗时，音色请自行试听。

本次使用独立运行目录，PyTorch 2.5.1 + CUDA 11.8、Transformers 4.51.3、fast-langdetect 0.3.2、split-lang 2.0.7。
项目回归测试另验证了「打字问题 → DeepSeek 回答切句 → 同一回答交给语音服务」以及设置页的 12 组选项与试听入口；
该链路回归使用隔离的对话接口，不代表已接入实时天气数据。

## 常见问题

- **显示未准备配置**：确认项目根目录有 `yoimiya-voice.local.json`，其中参考 WAV 路径有效。移动项目后重新运行准备命令更新绝对路径。
- **只有系统朗读**：先点「启动并加载所选组合」或「试听角色声音」，查看按钮下方的启动进度和错误。检查模型与参考音频是否有效；完整启动日志位于本地配置旁的 `yoimiya-voice-service.log`。开启系统回退时，服务失败仍会朗读同一段回复，但不是克隆音色。
- **服务启动报缺少底模或 Python 模块**：使用支持所选版本的完整运行环境；准备脚本只导入模型，不自动安装推理依赖。
- **`CUDA out of memory`**：关闭其他占用显存的程序，重启服务后再试较轻的组合。不同模型的显存和延迟需要分别实测。
- **打包版找不到本地配置**：将 `yoimiya-voice.local.json` 放在 exe 同级目录；单文件 portable 放在外层启动 exe 同级。权重与服务独立运行，不装进挂件的 asar。

角色素材与官方原声归原权利人所有。项目许可见 [LICENSE](../LICENSE)。

### 语音服务退出并提示缺少 jieba_fast 词典

若日志末尾为 `FileNotFoundError`，路径指向 `jieba_fast/dict.txt` 或 `jieba_fast/analyse/idf.txt`，请先在挂件设置页重新启动本地语音服务。挂件会检查同一 Python 环境下的 `jieba` 副本，只有大小和 SHA-256 均符合 `jieba_fast` 的 `RECORD` 安装清单才会补齐缺失文件。现有文件保持不变。

此自动修复仅在挂件启动本地服务前执行。若校验失败或使用命令行独立启动，请从相同版本的整合包恢复上述缺失文件。无需重新下载角色模型。
