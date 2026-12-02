@echo off
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\launcher\launch.ps1" -DisplayOnly %*
set "status=%errorlevel%"
if not "%status%"=="0" pause
exit /b %status%
