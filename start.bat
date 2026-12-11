@echo off
chcp 65001 >nul
title Service Launcher
cd /d "%~dp0"
echo 正在启动 Service Launcher 管理页面...
start "" http://127.0.0.1:3777
node server.js
pause
