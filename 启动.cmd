@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "ELECTRON_RUN_AS_NODE="
if not exist "node_modules\electron\dist\electron.exe" goto missing
if not exist "out\main\index.js" goto missing
if not exist "out\renderer\index.html" goto missing
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
:missing
echo TraceMemo runtime or app files missing. Check paths in this launcher.
pause
exit /b 1
