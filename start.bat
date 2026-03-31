@echo off
title Skill Vault - Antigravity Bundle Manager
echo.
echo  ================================
echo    Skill Vault Bundle Manager
echo  ================================
echo.
cd /d "%~dp0"

:: Kill any existing process on port 3847
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3847 " 2^>nul') do (
    taskkill /F /PID %%a >nul 2>&1
)
timeout /t 1 /nobreak >nul

echo Starting server...
start "" "http://localhost:3847"
node server.js
pause
