@echo off
setlocal DisableDelayedExpansion
"%~dp0resources\node.exe" "%~dp0resources\app\out\team-server\cli\main.js" %*
exit /b %errorlevel%
