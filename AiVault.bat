@echo off
title AiVault v1.0.0 - Antigravity Bundle Manager
echo.
echo  ======================================
echo    AiVault Bundle Manager v1.0.0
echo  ======================================
echo.
cd /d "%~dp0"

:: Kill any existing process running on port 3847
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3847 " 2^>nul') do (
    taskkill /F /PID %%a >nul 2>&1
)
timeout /t 1 /nobreak >nul

echo Starting AiVault Server (v1.0.0)...
start "" "http://localhost:3847"
node server.js
pause
