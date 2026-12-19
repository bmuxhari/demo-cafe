@echo off
rem Kaapi KOT: stops the print helper and stops it starting with this computer. install.bat starts it again.
cd /d "%~dp0"
echo stop> stop.flag
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Kaapi KOT.vbs" >nul 2>&1
taskkill /IM kaapi-kot.exe /F >nul 2>&1
ping -n 13 127.0.0.1 >nul
echo.
echo   Kaapi KOT is stopped and won't start with this computer. Nothing prints from here now.
echo   To start it again, double-click install.bat.
echo.
pause
