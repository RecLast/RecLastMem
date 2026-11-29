@echo off
setlocal
set LOCK=%APPDATA%\RecLastMem\instance.lock

if not exist "%LOCK%" (
  echo RecLastMem is not running.
  exit /b 0
)

set /p PID=<"%LOCK%"
echo Stopping RecLastMem (pid %PID%)...
taskkill /PID %PID% /F >nul 2>nul
del /q "%LOCK%" >nul 2>nul
if errorlevel 1 (
  echo Could not stop pid %PID%. It may have already exited.
) else (
  echo Stopped.
)
