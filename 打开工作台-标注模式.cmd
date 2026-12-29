@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "WORKOS_PORT="
set "WORKOS_DATA_DIR="
call "打开工作台.cmd" --annotate
exit /b %errorlevel%
