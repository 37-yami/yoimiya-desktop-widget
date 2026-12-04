@echo off
rem ============================================================
rem  Start the local GPT-SoVITS voice service (api_v2) at
rem  http://127.0.0.1:9880 for the widget. Keep this window
rem  open while chatting; closing it stops the service.
rem  Deploy the official Windows package to GPT-SoVITS\ first
rem  (see docs\gpt-sovits-setup.md).
rem ============================================================
chcp 65001 >nul
title Yoimiya voice service (GPT-SoVITS)
set "PKG=%~dp0..\GPT-SoVITS\GPT-SoVITS-v3lora-20250228"
if not exist "%PKG%\api_v2.py" (
  echo [ERROR] GPT-SoVITS package not found under "%PKG%".
  echo Follow docs\gpt-sovits-setup.md to extract it into the GPT-SoVITS folder first.
  pause
  exit /b 1
)
cd /d "%PKG%"
echo 正在加载模型，大约需要 1 分钟……
echo 看到 "Uvicorn running on http://127.0.0.1:9880" 就说明服务已就绪，可以回挂件里聊天了。
echo 关闭本窗口 = 关闭语音服务。
runtime\python.exe api_v2.py -a 127.0.0.1 -p 9880 -c GPT_SoVITS/configs/tts_infer.yaml
echo.
echo 服务已退出。如果是意外退出，把上面的报错发给 AI 即可。
pause
