@echo off
setlocal EnableExtensions
title Robin Pictures - Sprite Animation Generator

set "ROOT=%~dp0"
set "PROJECT=%ROOT%app"
set "URL=http://127.0.0.1:8787"
set "OPEN_BROWSER=1"
if /i "%~1"=="/nobrowser" set "OPEN_BROWSER=0"

set "NODE_EXE="
if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" (
  set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
)
if defined NODE_EXE goto node_ready
for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"
:node_ready

if not defined NODE_EXE (
  echo [ERROR] Node.js not found. Install Node.js 20+ or launch with the DSH runtime available.
  pause
  exit /b 1
)
if not exist "%PROJECT%\server.mjs" (
  echo [ERROR] Project not found: "%PROJECT%"
  pause
  exit /b 1
)

curl.exe -fsS --max-time 2 "%URL%/health" >nul 2>nul
if not errorlevel 1 goto already_running

echo Starting Robin Pictures at %URL% ...
if "%OPEN_BROWSER%"=="1" start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 1200; Start-Process '%URL%'"
cd /d "%PROJECT%"
"%NODE_EXE%" server.mjs
if errorlevel 1 (
  echo.
  echo [ERROR] The server exited. Check the message above.
  pause
)
endlocal
exit /b 0

:already_running
echo Robin Pictures is already running: %URL%
if "%OPEN_BROWSER%"=="1" start "" "%URL%"
endlocal
exit /b 0
