#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 BWIKI 原神 WIKI 抓取角色语音页的全部中文语音（两步式）。

页面：https://wiki.biligame.com/ys/<角色名>语音
  - 内容按标签页分组（角色语音 / 元素战技 / 元素爆发 / 打开宝箱 / ...）
  - 每条语音含 中/日/英/韩 四个音频和四语台词

第一步：抓取页面，把全部链接存到 <角色名>/links.txt（纯直链，一行一个）
        和 <角色名>/manifest.json（标签/标题/台词/四语直链）。
第二步：只读取已保存的 links.txt 下载，不再访问 wiki 页面。
        文件按音频真实格式落盘（个别文件在 WIKI 上叫 .mp3，内容其实是 Ogg）。

用法：
  python scripts/fetch_bwiki_voices.py --from-list docs/voices/2026-12-04-yoimiya-zh-links.txt
                                                    # 按仓库快照下载，不访问 WIKI 页面
  python fetch_bwiki_voices.py                      # 一步到位：先存链接，再下载
  python fetch_bwiki_voices.py --links-only         # 只做第一步：抓取并保存全部链接
  python fetch_bwiki_voices.py --from-links         # 只做第二步：按已保存的 links.txt 下载
  python fetch_bwiki_voices.py --character 神里绫华   # 其他角色
  python fetch_bwiki_voices.py --lang all            # 四种语言全部下载
  python fetch_bwiki_voices.py --force               # 已存在的文件也重新下载

默认输出到项目根目录 .source-assets/bwiki-voices/<角色名>，不会进入 Git。
"""

import argparse
import hashlib
import html
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path, PureWindowsPath
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request, urlopen

WIKI_BASE = "https://wiki.biligame.com/ys/"
OUT_ROOT = Path(__file__).resolve().parents[1] / '.source-assets' / 'bwiki-voices'
LINKS_FILE = "links.txt"
MANIFEST_FILE = "manifest.json"
INDEX_FILE = "语音清单.md"

# 页面语言标记 -> 语言代码；字典顺序即页面默认的音频列顺序
LANG_CODES = {"中": "zh", "日": "ja", "英": "en", "韩": "ko"}
ALL_LANGS = list(LANG_CODES.values())
LANG_LABELS = {"zh": "中文", "ja": "日语", "en": "英语", "ko": "韩语"}
# 台词 div 的 class 后缀 -> 语言代码
TEXT_CLASSES = {"chs": "zh", "jp": "ja", "en": "en", "kr": "ko"}
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

TAB_NAME_RE = re.compile(
    r'<li class="[^"]*bili-list-style[^"]*"[^>]*>\s*<span class="tab-panel">(.*?)</span>', re.S
)
TAB_CONTENT_RE = re.compile(r'<div class="resp-tab-content"[^>]*>')
# 桌面版条目：从 visible-md 起，到紧随其后的移动版 visible-xs 为止
DESKTOP_BLOCK_RE = re.compile(
    r'<div class="visible-md visible-sm visible-lg">(.*?)<div class="visible-xs">', re.S
)
MOBILE_TABLE_RE = re.compile(r'<div class="visible-xs">\s*(<table[^>]*>.*?</table>)', re.S)
ROW_RE = re.compile(r"<tr[^>]*>(.*?)</tr>", re.S)
TH_RE = re.compile(r"<th[^>]*>(.*?)</th>", re.S)
# 允许捕获空值：WIKI 上部分条目的某些语言槽位 data-src 为空，需保持槽位与语言标注对齐
DATA_SRC_RE = re.compile(r'data-src="([^"]*)"')
TEXT_DIV_RE = re.compile(
    r'<div class="voice_text_(chs|jp|en|kr)(_m)?(?:\s[^"]*)?"[^>]*>(.*?)</div>', re.S
)
TITLE_CELL_RE = re.compile(r'font-weight:bold">(.*?)</div>', re.S)
REVISION_RE = re.compile(r'"wgRevisionId":(\d+)')
TAG_RE = re.compile(r"<[^>]+>")
BR_RE = re.compile(r"<br\s*/?>", re.I)
INVALID_FILENAME_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]')


def warn(message):
    print(f"警告：{message}", file=sys.stderr)


def clean_text(fragment, inline=False):
    """去掉 HTML 标签、还原实体、压缩空白；inline=True 时合并为一行。"""
    text = html.unescape(TAG_RE.sub("", BR_RE.sub("\n", fragment)))
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.split("\n")]
    lines = [line for line in lines if line]
    return " ".join(lines) if inline else "\n".join(lines)


def safe_filename(name):
    """替换 Windows 文件名非法字符，并去掉结尾的点/空格。"""
    name = INVALID_FILENAME_RE.sub("_", name).rstrip(" .")
    return name or "untitled"


def human_size(num_bytes):
    if num_bytes < 1024:
        return f"{num_bytes} B"
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes / 1024 / 1024:.2f} MB"


def http_get(url, referer=None, retries=3, timeout=60):
    """带重试的 GET，返回响应字节。"""
    headers = {"User-Agent": UA, "Accept": "*/*"}
    if referer:
        headers["Referer"] = referer
    last_err = None
    for attempt in range(1, retries + 1):
        try:
            with urlopen(Request(url, headers=headers), timeout=timeout) as resp:
                return resp.read()
        except Exception as err:  # 网络抖动/超时，重试
            last_err = err
            if attempt < retries:
                time.sleep(1.5 * attempt)
    raise RuntimeError(f"请求失败：{url}（{last_err}）")


# 真实格式 -> 扩展名。WIKI 上部分文件虽以 .mp3 命名，实际是 Ogg 音频，按真实格式落盘
AUDIO_EXTS = {
    "mp3": ".mp3",
    "ogg-vorbis": ".ogg",
    "ogg-opus": ".ogg",
    "ogg-flac": ".ogg",
    "ogg": ".ogg",
    "flac": ".flac",
    "wav": ".wav",
    "m4a": ".m4a",
}


def detect_audio(data):
    """按魔数识别音频容器，返回格式名；不是音频（如错误页）返回 None。"""
    if len(data) < 16:
        return None
    head = data[:16]
    # MPEG 音频：ID3 标签，或帧同步字 + 非保留的版本/层位
    if head[:3] == b"ID3":
        return "mp3"
    if (
        head[0] == 0xFF
        and (head[1] & 0xE0) == 0xE0
        and (head[1] & 0x18) != 0x08
        and (head[1] & 0x06) != 0x00
    ):
        return "mp3"
    if head[:4] == b"OggS":
        codec = data[28:40]  # Ogg 首页第 28 字节起是编解码器标识
        if codec.startswith(b"\x01vorbis"):
            return "ogg-vorbis"
        if codec.startswith(b"OpusHead"):
            return "ogg-opus"
        if codec.startswith(b"\x7fFLAC"):
            return "ogg-flac"
        return "ogg"
    if head[:4] == b"fLaC":
        return "flac"
    if head[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "wav"
    if data[4:8] == b"ftyp":
        return "m4a"
    return None


# ---------------------------------------------------------------- 第一步：解析并存链接

def parse_desktop_blocks(content):
    """解析桌面版条目：标题、音频（按默认语言顺序）、台词。"""
    entries = []
    for block in DESKTOP_BLOCK_RE.findall(content):
        title_match = TITLE_CELL_RE.search(block)
        urls = [html.unescape(u) for u in DATA_SRC_RE.findall(block)]
        texts = {TEXT_CLASSES[c]: clean_text(t) for c, _, t in TEXT_DIV_RE.findall(block)}
        entries.append(
            {
                "title": clean_text(title_match.group(1), inline=True) if title_match else "",
                "urls": urls,
                "texts": texts,
            }
        )
    return entries


def parse_mobile_tables(content):
    """解析移动版表格：语言行明确标注了每列音频的语言，比桌面版更可靠。"""
    entries = []
    for table_html in MOBILE_TABLE_RE.findall(content):
        title, langs, urls, texts = "", [], [], {}
        rows = ROW_RE.findall(table_html)
        for i, row in enumerate(rows):
            cells = [clean_text(c, inline=True) for c in TH_RE.findall(row)]
            if i == 0 and len(cells) == 1:
                title = cells[0]
            elif cells and all(c in LANG_CODES for c in cells):
                langs = [LANG_CODES[c] for c in cells]
            urls.extend(html.unescape(u) for u in DATA_SRC_RE.findall(row))
            texts.update(
                {TEXT_CLASSES[c]: clean_text(t) for c, _, t in TEXT_DIV_RE.findall(row)}
            )
        if not any(urls) and not texts:
            continue  # 不是语音条目（例如说明性表格）
        entries.append({"title": title, "langs": langs, "urls": urls, "texts": texts})
    return entries


def merge_entries(desktop, mobile):
    """以移动版表格为准（语言标注明确），并与桌面版交叉校验。"""
    entries = []
    for i, m in enumerate(mobile):
        d = desktop[i] if i < len(desktop) else None
        langs, urls = m["langs"], m["urls"]
        label = m["title"] or (d["title"] if d else "") or f"第{i + 1}条"
        if not langs or len(langs) != len(urls):
            # 语言行缺失或与音频数不符：只有音频恰好 4 个时才敢按默认顺序处理
            if len(urls) == len(ALL_LANGS):
                warn(f"「{label}」缺少语言标注，按默认顺序 中/日/英/韩 处理")
                langs = ALL_LANGS
            else:
                warn(f"「{label}」音频数（{len(urls)}）与语言标注不符，已跳过其音频")
                langs = []
        if d and (d["title"] != m["title"] or d["urls"] != m["urls"]):
            warn(f"「{label}」桌面版与移动版内容不一致，以移动版为准")
        # 台词以移动版为主，移动版缺的语言从桌面版补
        texts = dict(d["texts"] if d else {})
        texts.update({k: v for k, v in m["texts"].items() if v})
        # 空槽位（WIKI 缺该语言音频）不写入
        audio = {lang: url for lang, url in zip(langs, urls) if url}
        entries.append({"title": label, "audio": audio, "text": texts})
    return entries


def parse_page(src):
    """解析整页，返回 [{'index': 1, 'name': '角色语音', 'entries': [...]}, ...]。"""
    tab_names = [clean_text(t, inline=True) for t in TAB_NAME_RE.findall(src)]
    contents = TAB_CONTENT_RE.split(src)[1:]
    if not tab_names or len(tab_names) != len(contents):
        raise SystemExit(
            f"页面结构与预期不符：标签名 {len(tab_names)} 个，标签内容 {len(contents)} 段"
        )
    tabs = []
    for index, (name, content) in enumerate(zip(tab_names, contents), 1):
        desktop = parse_desktop_blocks(content)
        mobile = parse_mobile_tables(content)
        if len(desktop) != len(mobile):
            warn(
                f"标签「{name}」桌面版 {len(desktop)} 条 / 移动版 {len(mobile)} 条不一致，"
                "以移动版为准"
            )
        entries = merge_entries(desktop, mobile)
        for i, entry in enumerate(entries, 1):
            entry["index"] = i
        tabs.append({"index": index, "name": name, "entries": entries})
    return tabs


def save_links(out_dir, character, page_url, src, langs):
    """第一步：写 manifest.json（结构化）与 links.txt（纯直链，一行一个）。"""
    tabs = parse_page(src)
    total = sum(len(t["entries"]) for t in tabs)
    if total == 0:
        raise SystemExit(f"未解析到任何语音条目，请确认页面 {page_url} 存在")
    revision = REVISION_RE.search(src)
    manifest = {
        "character": character,
        "source": page_url,
        "revision": int(revision.group(1)) if revision else None,
        "fetchedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "langs": langs,
        "entryCount": total,
        "tabs": [
            {
                "index": t["index"],
                "name": t["name"],
                "entries": [
                    {
                        "index": e["index"],
                        "title": e["title"],
                        "text": e["text"],
                        "audio": e["audio"],
                        "files": {},
                        "bytes": {},
                        "md5": {},
                        "format": {},
                    }
                    for e in t["entries"]
                ],
            }
            for t in tabs
        ],
    }
    urls = collect_urls(manifest)

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / MANIFEST_FILE).write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    # 固定用 LF 换行，保证 aria2c -i / wget -i 等工具都能直接读取
    (out_dir / LINKS_FILE).write_text("\n".join(urls) + "\n", encoding="utf-8", newline="\n")

    print(f"共 {total} 条语音，其中 {sum(1 for t in tabs for e in t['entries'] if e['audio'])} 条带音频")
    for t in tabs:
        print(f"  [{t['index']:02d}] {t['name']}：{len(t['entries'])} 条")
    print(f"已保存 {len(urls)} 条链接 -> {out_dir / LINKS_FILE}")
    print(f"结构化清单（标题/台词/四语直链）-> {out_dir / MANIFEST_FILE}")


def collect_urls(manifest):
    """按清单顺序取出所选语言的全部直链。"""
    return [
        e["audio"][lang]
        for t in manifest["tabs"]
        for e in t["entries"]
        for lang in manifest["langs"]
        if lang in e["audio"]
    ]


# ---------------------------------------------------------------- 第二步：按链接下载

def read_links(out_dir):
    links_path = out_dir / LINKS_FILE
    if not links_path.exists():
        raise SystemExit(f"未找到已保存的链接清单 {links_path}，请先运行 --links-only")
    lines = links_path.read_text(encoding="utf-8").splitlines()
    return [line.strip() for line in lines if line.strip()]


def read_download_list(list_path, out_dir):
    """Read a checked-in URL + Tab + relative filename snapshot, without fetching the page."""
    root = Path(out_dir).resolve()
    jobs, targets = [], set()
    for number, line in enumerate(Path(list_path).read_text(encoding='utf-8-sig').splitlines(), 1):
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        fields = line.split('\t')
        if len(fields) > 2:
            raise ValueError(f'Line {number}: expected URL or URL + Tab + relative filename')
        url = fields[0].strip()
        parsed = urlsplit(url)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError(f'Line {number}: invalid HTTP(S) audio URL')
        rel = fields[1].strip() if len(fields) == 2 else f'{number:03d}_{safe_filename(unquote(parsed.path.rsplit("/", 1)[-1]))}'
        rel = rel.replace('\\', '/')
        path = Path(rel)
        if not rel or path.is_absolute() or PureWindowsPath(rel).drive or '..' in path.parts:
            raise ValueError(f'Line {number}: filename must stay within the output directory')
        if any(part != safe_filename(part) for part in path.parts):
            raise ValueError(f'Line {number}: invalid filename')
        if path.suffix.lower() not in set(AUDIO_EXTS.values()):
            raise ValueError(f'Line {number}: unsupported audio filename extension')
        stem = path.with_suffix('')
        if not (root / stem).resolve().is_relative_to(root):
            raise ValueError(f'Line {number}: output path escapes the destination')
        normalized = stem.as_posix().casefold()
        if normalized in targets:
            raise ValueError(f'Line {number}: duplicate output filename')
        targets.add(normalized)
        jobs.append((url, stem.as_posix()))
    if not jobs:
        raise ValueError('The link list contains no audio entries')
    return jobs


def download_list(list_path, out_dir, force=False):
    """Download the public snapshot; the wiki HTML and local manifest are not required."""
    jobs = read_download_list(list_path, out_dir)
    out_dir = Path(out_dir)
    results, failures = [], []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(download_one, url, out_dir / stem, WIKI_BASE, force):
                   (url, stem) for url, stem in jobs}
        for future in as_completed(futures):
            url, stem = futures[future]
            try:
                status, size, md5, fmt = future.result()
                filename = stem + AUDIO_EXTS[fmt]
                results.append({'url': url, 'file': filename, 'bytes': size, 'md5': md5, 'format': fmt})
                print(f'[{status}] {filename} ({human_size(size)})')
            except Exception as error:
                failures.append({'url': url, 'file': stem, 'error': str(error)})
                warn(f'{stem}: {error}')
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / 'download-report.json').write_text(json.dumps({
        'list': str(Path(list_path).resolve()), 'files': sorted(results, key=lambda item: item['file']),
        'failures': failures,
    }, ensure_ascii=False, indent=2), encoding='utf8')
    print(f'完成：{len(results)}/{len(jobs)}，失败 {len(failures)}；输出目录：{out_dir.resolve()}')
    return bool(failures)


def target_rel(tab, entry, lang, langs):
    """目标相对路径（不含扩展名，扩展名在下载后按真实格式补）：
    <标签序号_标签名>/<条目序号_标题>[.语言]。"""
    tab_dir = f"{tab['index']:02d}_{safe_filename(tab['name'])}"
    stem = f"{entry['index']:02d}_{safe_filename(entry['title'])}"
    suffix = f".{lang}" if len(langs) > 1 else ""  # 只下载一种语言时不加语言后缀
    return f"{tab_dir}/{stem}{suffix}"


def download_one(url, stem, referer, force):
    """下载单个音频到 <stem><真实格式扩展名>；已存在且有效时跳过。
    返回 (状态, 字节数, md5, 格式)。"""
    if not force:
        for ext in sorted(set(AUDIO_EXTS.values())):
            existing = Path(str(stem) + ext)
            if existing.exists() and existing.stat().st_size > 0:
                data = existing.read_bytes()
                fmt = detect_audio(data)
                if fmt:
                    return "跳过", len(data), hashlib.md5(data).hexdigest(), fmt
    data = http_get(url, referer=referer)
    fmt = detect_audio(data)
    if not fmt:
        raise RuntimeError(f"不是可识别的音频（前 16 字节 {data[:16]!r}）：{url}")
    dest = Path(str(stem) + AUDIO_EXTS[fmt])
    dest.parent.mkdir(parents=True, exist_ok=True)
    # 先写临时文件再改名，避免中断后留下半截文件被当成已下载
    part = dest.with_name(dest.name + ".part")
    try:
        part.write_bytes(data)
        part.replace(dest)
    finally:
        part.unlink(missing_ok=True)
    return "下载", len(data), hashlib.md5(data).hexdigest(), fmt


def run_download(out_dir, force):
    """第二步：只读取 links.txt / manifest.json 下载，并把结果写回 manifest。"""
    manifest_path = out_dir / MANIFEST_FILE
    if not manifest_path.exists():
        raise SystemExit(f"未找到 {manifest_path}，请先运行 --links-only")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    langs, page_url = manifest["langs"], manifest["source"]

    # 直链 -> (标签, 条目, 语言)，用于给链接配上标题和文件名
    located = {
        e["audio"][lang]: (t, e, lang)
        for t in manifest["tabs"]
        for e in t["entries"]
        for lang in langs
        if lang in e["audio"]
    }
    jobs = []
    for url in read_links(out_dir):
        if url in located:
            tab, entry, lang = located[url]
            rel = target_rel(tab, entry, lang, langs)
        else:  # 用户手工加进 links.txt 的链接：按原文件名放到「其他」目录
            warn(f"链接不在清单中，按原文件名下载：{url}")
            basename = re.sub(r"\.[A-Za-z0-9]{1,5}$", "", unquote(url).rsplit("/", 1)[-1])
            rel = f"其他/{safe_filename(basename)}"
        jobs.append((url, rel))

    print(f"读取 {len(jobs)} 条链接 <- {out_dir / LINKS_FILE}")
    print(f"输出目录：{out_dir}\n")
    stats = {"下载": 0, "跳过": 0}
    failures = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {
            pool.submit(download_one, url, out_dir / rel, page_url, force): (url, rel)
            for url, rel in jobs
        }
        for future in as_completed(futures):
            url, rel = futures[future]
            try:
                status, size, md5, fmt = future.result()
            except Exception as err:
                failures.append((rel, str(err)))
                warn(f"下载失败 {rel}：{err}")
                continue
            stats[status] += 1
            path = rel + AUDIO_EXTS[fmt]
            if url in located:
                entry, lang = located[url][1], located[url][2]
                entry["files"][lang] = path
                entry["bytes"][lang] = size
                entry["md5"][lang] = md5
                entry.setdefault("format", {})[lang] = fmt  # 兼容旧版清单（无 format 字段）
            note = "" if fmt == "mp3" else f"  <- 链接为 .mp3，实际是 {fmt}"
            print(f"  [{status}] {path}  {human_size(size)}{note}")

    file_count = sum(len(e["files"]) for t in manifest["tabs"] for e in t["entries"])
    total_bytes = sum(sum(e["bytes"].values()) for t in manifest["tabs"] for e in t["entries"])
    manifest["fileCount"] = file_count
    manifest["totalBytes"] = total_bytes
    manifest["downloadedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    write_markdown(out_dir, manifest)

    print(
        f"\n完成：新下载 {stats['下载']} 个，跳过已存在 {stats['跳过']} 个，"
        f"失败 {len(failures)} 个；共 {file_count} 个文件，{human_size(total_bytes)}"
    )
    print(f"清单：{out_dir / INDEX_FILE}")
    if failures:
        for rel, err in failures:
            print(f"  失败：{rel}  {err}")
        sys.exit(1)


def md_cell(text):
    """转义 Markdown 表格单元格里的竖线和换行。"""
    return text.replace("|", "\\|").replace("\n", "<br>")


def write_markdown(out_dir, manifest):
    """生成人可读的语音清单：序号 / 标题 / 台词 / 文件 / 大小。"""
    langs = manifest["langs"]
    tabs = manifest["tabs"]
    entry_count = sum(len(t["entries"]) for t in tabs)
    text_lang = "zh" if "zh" in langs else langs[0]

    lines = [
        f"# {manifest['character']} · 语音清单",
        "",
        f"- 来源：{manifest['source']}",
        f"- 抓取时间：{manifest['fetchedAt']}",
        f"- 共 {entry_count} 条语音，已下载 {manifest.get('fileCount', 0)} 个"
        f"{'、'.join(LANG_LABELS[l] for l in langs)}音频，合计 {human_size(manifest.get('totalBytes', 0))}",
    ]
    # 链接后缀与真实格式不一致的文件单独说明
    odd = [
        e["files"][lang]
        for t in tabs
        for e in t["entries"]
        for lang in langs
        if lang in e["files"] and e.get("format", {}).get(lang) != "mp3"
    ]
    if odd:
        lines.append(
            f"- 注意：其中 {len(odd)} 个文件在 WIKI 上以 .mp3 命名，但内容实际是 Ogg 音频，"
            "已按真实格式保存为 .ogg"
        )
    lines.append("")
    for t in tabs:
        lines.append(f"## {t['index']:02d} {t['name']}（{len(t['entries'])} 条）")
        lines.append("")
        lines.append("| # | 标题 | 台词 | 文件 | 大小 |")
        lines.append("|---|---|---|---|---|")
        for e in t["entries"]:
            downloaded = [l for l in langs if l in e["files"]]
            files = "<br>".join(f"`{e['files'][l]}`" for l in downloaded) or "—"
            sizes = "<br>".join(human_size(e["bytes"][l]) for l in downloaded) or "—"
            lines.append(
                f"| {e['index']} | {md_cell(e['title'])} "
                f"| {md_cell(e['text'].get(text_lang, ''))} | {files} | {sizes} |"
            )
        lines.append("")
    (out_dir / INDEX_FILE).write_text("\n".join(lines), encoding="utf-8")


def parse_args():
    parser = argparse.ArgumentParser(description="从 BWIKI 原神 WIKI 抓取角色语音（两步式）")
    parser.add_argument("--character", default="宵宫", help="角色名（默认：宵宫）")
    parser.add_argument(
        "--lang", default="zh", choices=ALL_LANGS + ["all"], help="要下载的语言（默认：zh）"
    )
    parser.add_argument("--out", help="输出目录（默认：项目根目录/.source-assets/bwiki-voices/<角色名>）")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        '--from-list', type=Path, metavar='FILE',
        help='按仓库提供的 URL + Tab + 文件名清单下载，不访问 WIKI 页面',
    )
    mode.add_argument(
        "--links-only", action="store_true", help="只做第一步：抓取页面并保存全部链接，不下载"
    )
    mode.add_argument(
        "--from-links",
        action="store_true",
        help="只做第二步：按已保存的 links.txt 下载，不再访问 wiki 页面",
    )
    parser.add_argument("--force", action="store_true", help="已存在的文件也重新下载")
    return parser.parse_args()


def main():
    # Windows 控制台默认不是 UTF-8，显式切换避免中文乱码/报错
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    args = parse_args()
    langs = ALL_LANGS if args.lang == "all" else [args.lang]
    out_dir = Path(args.out) if args.out else OUT_ROOT / args.character
    if args.from_list:
        try:
            failed = download_list(args.from_list, out_dir, args.force)
        except (OSError, ValueError) as error:
            raise SystemExit(str(error)) from error
        raise SystemExit(int(failed))

    if not args.from_links:
        page_url = WIKI_BASE + quote(args.character + "语音")
        print(f"抓取页面：{page_url}")
        src = http_get(page_url).decode("utf-8", errors="replace")
        save_links(out_dir, args.character, page_url, src, langs)
        if args.links_only:
            return
        print()
    run_download(out_dir, args.force)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError) as error:
        raise SystemExit(str(error)) from error
