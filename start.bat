@echo off
title EduControl Pro
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js topilmadi. Node.js 24 yoki yangisini o'rnating: https://nodejs.org & pause & exit /b 1)
node tools\start.js
pause
