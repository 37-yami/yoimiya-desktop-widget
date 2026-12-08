@echo off
chcp 65001 >nul
title Yoimiya fine-tuned voice service
cd /d "%~dp0.."
python scripts\start_finetuned_tts.py %*
echo.
echo Voice service stopped. See docs\gpt-sovits-setup.md for troubleshooting.
pause
