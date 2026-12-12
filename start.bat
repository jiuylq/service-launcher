@echo off
rem 有些终端的 PATH 不包含 System32，会导致 chcp、where 不可用，这里统一补上
set "PATH=%SystemRoot%\System32;%SystemRoot%;%PATH%"
"%SystemRoot%\System32\chcp.com" 65001 >nul
title Service Launcher
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  rem PATH 中找不到 node 时，到常见的安装位置查找
  if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
  if exist "%ProgramFiles%\Volta\node.exe" set "PATH=%ProgramFiles%\Volta;%PATH%"
  if exist "%LOCALAPPDATA%\Volta\node.exe" set "PATH=%LOCALAPPDATA%\Volta;%PATH%"
)

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js，请先安装：https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules\express" (
  echo 首次运行，正在安装依赖...
  call npm install
)

if not defined PORT set PORT=3777
start "" http://127.0.0.1:%PORT%
node server\index.js
pause
