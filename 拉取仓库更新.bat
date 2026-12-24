@echo off
setlocal EnableExtensions
chcp 65001 >nul
title 知更鸟影业 - 拉取仓库更新

set "REPO_URL=https://github.com/likeChinaese/zhigengniao-yingye.git"
set "ROOT=%~dp0"
set "TARGET=%ROOT%知更鸟影业"
set "BASE=%ROOT:~0,-1%"
set "WORK=%BASE%"
cd /d "%ROOT%"

echo ============================================================
echo   知更鸟影业 - 拉取仓库更新
echo ============================================================
echo.
echo 仓库地址：
echo %REPO_URL%
echo.
if exist "%ROOT%.git\" goto confirm_pull
if exist "%TARGET%\.git\" goto existing_clone
goto confirm_clone

:existing_clone
set "WORK=%TARGET%"
:confirm_pull
echo 当前目录已经是 Git 仓库。
echo 按 Enter 后将从 GitHub 拉取最新 main 分支到：
echo %WORK%
goto confirm

:confirm_clone
echo 当前目录还不是 Git 仓库。
echo 按 Enter 后将从 GitHub 克隆公开仓库到：
echo %TARGET%
goto confirm

:confirm
echo.
set "CONFIRM="
set /p "CONFIRM=按 Enter 开始拉取，输入 N 取消: "
if /i "%CONFIRM%"=="N" goto cancelled

set "GIT_EXE="
for /f "delims=" %%I in ('where git 2^>nul') do if not defined GIT_EXE set "GIT_EXE=%%I"
if not defined GIT_EXE if exist "%ProgramFiles%\Git\cmd\git.exe" set "GIT_EXE=%ProgramFiles%\Git\cmd\git.exe"
if not defined GIT_EXE if exist "%ProgramFiles(x86)%\Git\cmd\git.exe" set "GIT_EXE=%ProgramFiles(x86)%\Git\cmd\git.exe"
if not defined GIT_EXE if exist "%LOCALAPPDATA%\Programs\Git\cmd\git.exe" set "GIT_EXE=%LOCALAPPDATA%\Programs\Git\cmd\git.exe"
if not defined GIT_EXE goto no_git
for %%I in ("%GIT_EXE%") do set "GIT_BIN_DIR=%%~dpI"
set "PATH=%GIT_BIN_DIR%;%PATH%"

if /i not "%WORK%"=="%BASE%" goto pull_existing
if exist "%ROOT%.git\" goto pull_existing
if exist "%TARGET%\*" goto clone_exists
echo.
echo 正在克隆公开仓库，请稍候...
git clone --branch main --single-branch "%REPO_URL%" "%TARGET%"
if errorlevel 1 goto clone_failed
set "WORK=%TARGET%"
echo.
echo 拉取完成。后续再次运行本脚本即可更新。
goto show_version

:pull_existing
set "ORIGIN="
for /f "delims=" %%O in ('git -C "%WORK%" remote get-url origin 2^>nul') do set "ORIGIN=%%O"
if not defined ORIGIN goto no_origin
if /i "%ORIGIN%"=="%REPO_URL%" goto same_origin
if /i "%ORIGIN%"=="https://github.com/likeChinaese/zhigengniao-yingye" goto same_origin
echo.
echo [错误] 当前仓库的 origin 不是知更鸟影业公开仓库：
echo %ORIGIN%
echo 为避免拉错或影响其他项目，脚本已停止。
goto finish_fail

:same_origin
set "BRANCH="
for /f "delims=" %%B in ('git -C "%WORK%" symbolic-ref --quiet --short HEAD 2^>nul') do set "BRANCH=%%B"
if /i not "%BRANCH%"=="main" goto wrong_branch
set "DIRTY="
for /f "delims=" %%S in ('git -C "%WORK%" status --porcelain') do set "DIRTY=1"
if defined DIRTY goto dirty
echo.
echo 正在从 GitHub 拉取最新 main 分支，请稍候...
git -C "%WORK%" pull --ff-only origin main
if errorlevel 1 goto pull_failed
echo.
echo 拉取完成。

:show_version
echo 当前版本：
git -C "%WORK%" log -1 --format="  %%h  %%s"
echo 保存位置：
echo %WORK%
goto finish_ok

:no_git
echo.
echo [错误] 未找到 Git。请先安装 Git for Windows：
echo https://git-scm.com/download/win
goto finish_fail

:clone_exists
echo.
echo [错误] 目标目录已存在且不是本仓库：
echo %TARGET%
echo 请先备份或重命名该目录，再重新运行本脚本。
goto finish_fail

:clone_failed
echo.
echo [错误] 克隆失败。请检查网络连接和上方 Git 错误信息。
goto finish_fail

:no_origin
echo.
echo [错误] 当前仓库没有名为 origin 的远程仓库，无法确认拉取来源。
goto finish_fail

:wrong_branch
echo.
echo [错误] 当前工作目录不在 main 分支，无法安全拉取。
echo 请先切换到 main 分支后再运行本脚本。
goto finish_fail

:dirty
echo.
echo [提示] 检测到未提交或未跟踪的本地文件：
git -C "%WORK%" status --short
echo 为保护本地修改，本次不自动拉取。
echo 请先提交、备份或清理这些文件后再试。
goto finish_fail

:pull_failed
echo.
echo [错误] 拉取失败。本地文件未被脚本覆盖。
echo 常见原因：网络连接失败、本地提交与远端分叉，或与远端更新冲突。
echo 请根据上方 Git 输出处理后重试。
goto finish_fail

:cancelled
echo.
echo 已取消，未做任何更改。
echo.
pause
endlocal
exit /b 0

:finish_ok
echo.
echo 操作完成。
echo.
pause
endlocal
exit /b 0

:finish_fail
echo.
echo 操作未完成。
echo.
pause
endlocal
exit /b 1
