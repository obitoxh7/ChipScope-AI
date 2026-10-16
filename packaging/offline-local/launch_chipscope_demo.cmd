@echo off
setlocal
rem Fixed wrapper; advanced port/profile options are available in Launch.ps1.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0Launch.ps1"
exit /b %errorlevel%
