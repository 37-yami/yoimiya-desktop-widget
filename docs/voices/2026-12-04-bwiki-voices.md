# 宵宫官方语音：来源与批量下载（2026-12-04）

语音来自 BWIKI 原神 WIKI 的「宵宫语音」页：<https://wiki.biligame.com/ys/宵宫语音>。
额外音频不复制进 Git 仓库。仓库保留获取脚本 [`scripts/fetch_bwiki_voices.py`](../../scripts/fetch_bwiki_voices.py)、本文和直链清单；下载结果默认保存在已被 Git 忽略的 `.source-assets/`。

## 怎么拿到

- 页面分 10 个标签页：角色语音、元素战技、元素爆发、打开宝箱、生命值低、同伴生命值低、倒下、受击、加入队伍、其他。
- 每条语音通常有 4 个播放器，按 **中 / 日 / 英 / 韩** 排列，第一个就是中文。
- 直链就写在页面 HTML 的 `data-src` 属性里，例如 `<div class="bikit-audio" data-src="https&#58;//patchwiki.biligame.com/images/ys/…">`。查看网页源代码（Ctrl+U）搜索 `bikit-audio` 就能拿到全部直链，不需要 F12 抓包。注意两点：源码里的冒号被转义成了 `&#58;`，复制后要换回 `:`；每条语音在页面里出现两次（桌面版和移动版各一份），取一份即可。

## 直链清单

[`2026-12-04-yoimiya-zh-links.txt`](./2026-12-04-yoimiya-zh-links.txt)：74 条中文语音直链，每行是「直链 + Tab + 保存路径」，保存路径即「序号_标签页/序号_标题」。

按清单重新下载（Python ≥ 3.10，只用标准库；在仓库根目录执行）：

```powershell
python scripts/fetch_bwiki_voices.py --from-list docs/voices/2026-12-04-yoimiya-zh-links.txt
# 或：npm.cmd run voices:download
```

默认输出为 `.source-assets/bwiki-voices/宵宫/`；`--out` 可指定别的目录。脚本自动重试网络请求、跳过已存在且能识别的音频，按真实格式保存，并生成本地 `download-report.json`。下载失败会返回非零退出码；再次执行相同命令即可重试，`--force` 才会重新下载已有音频。错误网页不会被当成音频，临时文件通过原子替换落盘。

### WIKI 更新后重新提取链接

```powershell
python scripts/fetch_bwiki_voices.py --links-only
python scripts/fetch_bwiki_voices.py --from-links
```

第一条访问来源页，保存本地 `links.txt`、`manifest.json`（标题、台词与四语链接）；第二条只读这两个本地文件下载。`--character` 可换角色，`--lang all` 可下载所有语言。网页结构变化时请核对新页面后再更新公开快照。

只想复现本次 74 条语音时，使用 `--from-list` 即可，不需要重新抓取 WIKI，也不需要已有的本地 manifest。

## 加入挂件的精选语音

在仓库根目录运行 `npm.cmd run voices:prepare`（或 `python scripts/prepare_widget_voices.py`），
按 [`widget-voice-selection.json`](./widget-voice-selection.json) 准备 18 条完整短录音。
优先复用已经下载的文件，缺少的单独下载；不需要安装 ffmpeg，也不调用 GPT-SoVITS。
脚本核对来源 MD5，保留真实 MP3 / Ogg 编码，再生成 `characters/yoimiya/voices/extra/manifest.json`。
只有全部成功才更新扩展清单，下载失败后可用相同命令重试。原始录音变化导致校验失败时，需要核对文字和时长后更新精选清单。

重启挂件后，原五条加上扩展共 23 条，文字、音频、情绪和动作同步；早午晚问候按本机时段参与抽取，
长台词的气泡显示到录音结束之后。关闭「AI 对话」后点击角色即可试听。
本次选用完整短句，避免机械裁剪截断对白，未选择受击、倒下及原五条的重复内容。

扩展录音与生成清单均不入库；源代码启动会读取，本机重新打包会带入，GitHub 的干净检出默认只有五条。
如素材在其他位置，可用 `python scripts/prepare_widget_voices.py --cache 素材目录`；目录内应保留直链清单的相对路径。
准备脚本支持 `--out` 自定义输出，但挂件只自动读取默认 `characters/yoimiya/voices/extra/`。

## 注意

- 清单是 2026-12-04 的快照（页面版本 576213）。WIKI 更新音频后直链可能失效，届时按上面的方法重新抓取；失败会记录在下载报告中，不会把错误响应保存成音频。
- 有 5 条在 WIKI 上叫 `.mp3`，内容其实是 Ogg Vorbis，清单里按真实格式记为 `.ogg`：「收到赠礼·其一」「收到赠礼·其二」「收到赠礼·其三」「同伴生命值低·其一」「同伴生命值低·其二」。
- 挂件支持 MP3 和 Ogg，不必为了播放改后缀或重新编码。手动修改基础角色包时，音频放进 `characters/yoimiya/voices/`，并同步 `manifest.json` 的 `lines` / `voices`；精选扩展使用上面的准备命令即可。
- 「受重击·其一」在 WIKI 上只有中文音频，日/英/韩三个槽位是空的。
- 想要其他语言：同一条语音的第 2～4 个播放器依次是日 / 英 / 韩。
- 官方语音版权归 miHoYo / HoYoverse 及官方 CV 所有，见 README「版权说明」。

## 本地产物（不入库）

`.source-assets/` 在 `.gitignore` 里，克隆仓库后没有下面这些文件：

- `.source-assets/bwiki-voices/宵宫/`：`links.txt`、`manifest.json`（标题 / 四语台词 / 四语直链 / MD5）、`语音清单.md`，以及 74 个音频（69 个 MP3 + 5 个 Ogg，共 24.42 MB）。
- `.source-assets/bwiki-voices/宵宫/download-report.json`：按公开快照下载时的本地结果与失败原因。
- `characters/yoimiya/voices/extra/`：精选 18 条录音与运行时扩展清单，由准备脚本生成。

这些是可选素材，不会自动改写 `characters/yoimiya/manifest.json`。GPT-SoVITS 微调留待后续进行，本次不包含模型微调或权重发布。
