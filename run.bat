@echo off
setlocal
cd /d "%~dp0"
start "SunriseBOT" cmd /k node server.js
timeout /t 3 /nobreak >nul
start "" https://localhost:4173/
