@echo off
rem Lia on your desktop (always on top). Starts tosu/Ollama/Lia's server if needed.
cd /d "%~dp0"
set "OLLAMA_MODELS=D:\Lia\models"
set "OLLAMA_EXE=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
powershell -NoProfile -Command "try { Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if errorlevel 1 if exist "%OLLAMA_EXE%" start "" /min "%OLLAMA_EXE%" serve
if exist "tools\tosu\tosu.exe" (
  tasklist /FI "IMAGENAME eq tosu.exe" | find /I "tosu.exe" >nul || start "" /min /D "tools\tosu" "tools\tosu\tosu.exe"
)
rem Relaunch after a crash (up to 5 times); a normal Quit (exit code 0) stops the loop.
start "" /min cmd /c "for /l %%i in (1,1,5) do (npx electron desktop\main.cjs --overlay && exit)"
