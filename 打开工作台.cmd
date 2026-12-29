@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
where node.exe >nul 2>&1
if errorlevel 1 (
  echo 请先安装 Node.js 24，再打开工作台。
  pause
  exit /b 1
)
if not exist "node_modules\" (
  echo 正在准备首次使用的本地依赖...
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto failure
)
set "mode="
if "%~1"=="--annotate" set "mode=--annotate"
node tools/start-work.mjs --open %mode%
if errorlevel 1 goto failure
exit /b 0
:failure
echo 工作台没有启动。请检查是否已有工作台正在使用相同目录或端口。
pause
exit /b 1
