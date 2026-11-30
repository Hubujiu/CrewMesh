@echo off
setlocal DisableDelayedExpansion
node "%~dp0..\out\team-server\cli\main.js" %*
exit /b %errorlevel%
