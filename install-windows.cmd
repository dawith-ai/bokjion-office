@echo off
rem Bokjion installer: asks for administrator rights, then runs selfhost\install-windows.ps1
fltmc >nul 2>&1
if %errorlevel% neq 0 (
  if not "%~1"=="" (
    echo Open PowerShell as administrator and run this command again.
    pause
    exit /b 1
  )
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0selfhost\install-windows.ps1" %*
echo.
pause
