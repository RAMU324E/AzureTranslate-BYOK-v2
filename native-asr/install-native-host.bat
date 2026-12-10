@echo off
cd /d "%~dp0"
node install-native-host.js
if errorlevel 1 (
  echo [ERROR] Failed to register Native Messaging Host.
  pause
  exit /b 1
)
echo [OK] Native Messaging Host registered successfully.
pause
