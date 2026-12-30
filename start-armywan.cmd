@echo off
setlocal
cd /d "%~dp0"
title ArmyWan Portal
node tools\portal.mjs %*
if errorlevel 1 (
  echo.
  echo Portal did not start. See the message above.
  pause
)
