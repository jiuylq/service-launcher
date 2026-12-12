@echo off
chcp 65001 >nul
title Service Launcher
cd /d "%~dp0"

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
