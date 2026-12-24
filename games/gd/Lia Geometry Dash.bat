@echo off
cd /d %~dp0
set /p LEVEL=Level name (to remember it by): 
..\osu\venv\Scripts\python.exe lia_gd.py --level "%LEVEL%"
pause
