@echo off
setlocal
cd /d "%~dp0"
start "" http://localhost:8123
where node >nul 2>nul
if %errorlevel%==0 (
  node serve.js
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
)
