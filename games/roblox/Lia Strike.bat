@echo off
rem Lia plays Lia Strike inside Roblox Studio. Press Play in Studio first. F10 stops her.
cd /d "%~dp0"
set "PY=..\osu\venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" lia_aim.py --skill good
pause
