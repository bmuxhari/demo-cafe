@echo off
rem Kaapi KOT: starts the print helper now, and every time this computer starts. Run it again after changing kaapi-kot.env.
cd /d "%~dp0"
title Kaapi KOT setup
echo.
echo   Kaapi KOT setup
echo   ---------------
if not exist "kaapi-kot.exe" ( echo   kaapi-kot.exe is missing from this folder. & goto :end )
if not exist "kaapi-kot.env" ( echo   kaapi-kot.env is missing from this folder. & goto :end )
findstr /r /c:"^KOT_PRINT_KEY=kpk_[0-9a-f]" "kaapi-kot.env" >nul
if errorlevel 1 (
  echo   The print key isn't in kaapi-kot.env yet.
  echo   In the admin: Settings ^> Kitchen printers ^> Print key ^> Make a print key.
  echo   Paste it after KOT_PRINT_KEY= in the file that opens now, save it, and run install.bat again.
  start "" notepad "kaapi-kot.env"
  goto :end
)

rem files copied from the internet: Windows asks before running them; this tells it they're fine
powershell -NoProfile -Command "Get-ChildItem -LiteralPath '%~dp0' | Unblock-File" >nul 2>&1

rem stop the one running now (a key change needs a restart)
echo stop> stop.flag
taskkill /IM kaapi-kot.exe /F >nul 2>&1
ping -n 13 127.0.0.1 >nul
del stop.flag >nul 2>&1

set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
> "%STARTUP%\Kaapi KOT.vbs" echo CreateObject("WScript.Shell").Run "wscript.exe ""%~dp0start-hidden.vbs""", 0, False
start "" wscript.exe "%~dp0start-hidden.vbs"
ping -n 7 127.0.0.1 >nul

echo.
echo   Done. Kaapi KOT is running in the background and starts with this computer.
echo   In the admin (Settings ^> Kitchen printers) the print key shows "last seen" within a minute.
echo.
echo   The last lines of its log (kot-log.txt):
echo.
powershell -NoProfile -Command "if (Test-Path '%~dp0kot-log.txt') { Get-Content -LiteralPath '%~dp0kot-log.txt' -Tail 8 }"
:end
echo.
pause
