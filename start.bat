@echo off
setlocal
cd /d "%~dp0"
title Lia
set "OLLAMA_MODELS=D:\Lia\models"
set "OLLAMA_EXE=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"

where node >nul 2>nul || (echo [X] Node.js not found. Install it from https://nodejs.org & pause & exit /b 1)
if not exist "%OLLAMA_EXE%" (echo [X] Ollama not installed. Run: winget install Ollama.Ollama & pause & exit /b 1)
if not exist "voice\tts-venv\Scripts\python.exe" echo [!] Speech environment missing: voice replies will not work. See voice\README.md
"voice\tts-venv\Scripts\python.exe" -c "import sys" >nul 2>nul || echo [!] Python 3.10 for voice is broken. Reinstall: winget install Python.Python.3.10 --version 3.10.11

rem Start Ollama if it is not already answering.
powershell -NoProfile -Command "try { Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if errorlevel 1 (
  echo Starting Ollama...
  start "" /min "%OLLAMA_EXE%" serve
  timeout /t 4 /nobreak >nul
)

rem tosu gives Lia the osu! song time and map (for "Lia plays osu!").
if exist "tools\tosu\tosu.exe" (
  tasklist /FI "IMAGENAME eq tosu.exe" | find /I "tosu.exe" >nul || start "" /min /D "tools\tosu" "tools\tosu\tosu.exe"
)

echo Opening Lia at http://127.0.0.1:4173
start "" http://127.0.0.1:4173
node server.js
pause
