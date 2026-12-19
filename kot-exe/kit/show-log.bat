@echo off
rem Kaapi KOT: the last 40 lines of what it did (kot-log.txt).
cd /d "%~dp0"
title Kaapi KOT log
tasklist /FI "IMAGENAME eq kaapi-kot.exe" | find /I "kaapi-kot.exe" >nul && (echo   Kaapi KOT is running.) || (echo   Kaapi KOT is NOT running. Double-click install.bat to start it.)
echo.
if exist kot-log.txt ( powershell -NoProfile -Command "Get-Content -LiteralPath '%~dp0kot-log.txt' -Tail 40" ) else ( echo   No log yet. )
echo.
pause
