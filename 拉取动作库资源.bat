@echo off
setlocal EnableExtensions
chcp 65001 >nul
title 知更鸟影业 - 拉取动作库资源

set "REPO_URL=https://github.com/hunmer/sprite-action-library.git"
set "REPO_URL_NO_GIT=https://github.com/hunmer/sprite-action-library"
set "ROOT=%~dp0"
set "DEST=%ROOT%动作库资源"
cd /d "%ROOT%"

echo ============================================================
echo   知更鸟影业 - 拉取动作库资源
echo ============================================================
echo.
echo 动作库资源仓库：
echo %REPO_URL%
echo.
if exist "%DEST%" goto check_existing
goto confirm_clone

:check_existing
if exist "%DEST%\.git\" goto confirm_pull
goto not_a_repo

:confirm_clone
echo 当前还没有动作库资源。
echo 按 Enter 后将从 GitHub 克隆到：
echo %DEST%
goto confirm

:confirm_pull
echo 当前目录已经是动作库资源仓库。
echo 按 Enter 后将从 GitHub 拉取最新 main 分支到：
echo %DEST%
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

if exist "%DEST%\.git\" goto pull_existing
echo.
echo 正在从 GitHub 克隆动作库资源，请稍候...
git clone --branch main --single-branch "%REPO_URL%" "%DEST%"
if errorlevel 1 goto clone_failed
goto verify_library

:pull_existing
set "ORIGIN="
for /f "delims=" %%O in ('git -C "%DEST%" remote get-url origin 2^>nul') do set "ORIGIN=%%O"
if not defined ORIGIN goto no_origin
if /i "%ORIGIN%"=="%REPO_URL%" goto same_origin
if /i "%ORIGIN%"=="%REPO_URL_NO_GIT%" goto same_origin
echo.
echo [错误] 当前动作库目录的 origin 不是 hunmer/sprite-action-library：
echo %ORIGIN%
echo 为避免拉错或覆盖其他仓库，脚本已停止。
goto finish_fail

:same_origin
set "BRANCH="
for /f "delims=" %%B in ('git -C "%DEST%" symbolic-ref --quiet --short HEAD 2^>nul') do set "BRANCH=%%B"
if /i not "%BRANCH%"=="main" goto wrong_branch
set "DIRTY="
for /f "delims=" %%S in ('git -C "%DEST%" status --porcelain') do set "DIRTY=1"
if defined DIRTY goto dirty
echo.
echo 正在从 GitHub 拉取最新动作库资源，请稍候...
git -C "%DEST%" pull --ff-only origin main
if errorlevel 1 goto pull_failed

:verify_library
if not exist "%DEST%\catalog.json" goto missing_catalog
echo.
echo 拉取完成。动作库资源已就绪：
echo %DEST%
echo 当前版本：
git -C "%DEST%" log -1 --format="  %%h  %%s"
echo 现在可以在知更鸟影业里打开“参考动作库”。
goto finish_ok

:no_git
echo.
echo [错误] 未找到 Git。请先安装 Git for Windows：
echo https://git-scm.com/download/win
goto finish_fail

:not_a_repo
echo [错误] 动作库资源目录已存在，但不是 Git 仓库：
echo %DEST%
echo 为保护现有文件，脚本不会覆盖或删除它。
echo 请先备份并重命名或移除该目录，然后重新运行本脚本。
goto finish_fail

:no_origin
echo.
echo [错误] 动作库目录没有名为 origin 的远程仓库，无法确认拉取来源。
goto finish_fail

:wrong_branch
echo.
echo [错误] 动作库仓库当前不在 main 分支，无法安全拉取。
echo 请先切换到 main 分支后再运行本脚本。
goto finish_fail

:dirty
echo.
echo [提示] 动作库目录中有未提交或未跟踪的本地文件：
git -C "%DEST%" status --short
echo 为保护本地修改，本次不自动拉取。
echo 请先提交、备份或清理这些文件后再试。
goto finish_fail

:clone_failed
echo.
echo [错误] 克隆动作库资源失败。
echo 请检查网络连接、上方 Git 错误信息，或稍后重新运行本脚本。
goto finish_fail

:pull_failed
echo.
echo [错误] 拉取动作库资源失败。本地文件未被脚本覆盖。
echo 常见原因：网络连接失败、本地提交与远端分叉，或与远端更新冲突。
echo 请根据上方 Git 输出处理后重试。
goto finish_fail

:missing_catalog
echo.
echo [错误] 拉取后没有找到 catalog.json，动作库资源可能不完整。
echo 请打开上面的动作库目录检查，或删除后重新运行本脚本。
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
