@echo off
chcp 65001 >nul
title Service Launcher
cd /d "%~dp0"

rem 首次运行自动安装依赖
if not exist "node_modules" (
  echo 正在安装依赖...
  call npm install
)

rem 前端未构建时自动构建
if not exist "web\dist\index.html" (
  echo 正在构建前端...
  call npm run build
)

echo 正在启动 Service Launcher 管理页面...
start "" http://127.0.0.1:3777
call npm start
pause
