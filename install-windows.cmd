@echo off
rem Bokjion installer: asks for administrator rights, then runs selfhost\install-windows.ps1
rem Opened inside the ZIP without extracting: say so in Korean (UTF-16 base64, so any code page works).
if not exist "%~dp0selfhost\install-windows.ps1" (
  if defined BOKJION_CHECK exit /b 3
  powershell -NoProfile -EncodedCommand QQBkAGQALQBUAHkAcABlACAALQBBAHMAcwBlAG0AYgBsAHkATgBhAG0AZQAgAFMAeQBzAHQAZQBtAC4AVwBpAG4AZABvAHcAcwAuAEYAbwByAG0AcwA7ACAAWwB2AG8AaQBkAF0AWwBXAGkAbgBkAG8AdwBzAC4ARgBvAHIAbQBzAC4ATQBlAHMAcwBhAGcAZQBCAG8AeABdADoAOgBTAGgAbwB3ACgAIgBVxZXNRMcgADy6AMggAIDUtMUgAPzIOMGUxi4AYABuAGAAbgAbvEDHIABaAEkAUAAgAAzTfMdExyAAyLmwxqTCIAAkxni5vcogAOiylM1cuCAABLJ0ueCsIAAnAFXFlc0gAIDUMK4nAHy5IADgrHi5IACktCwAIACA1LC5IAD001Sz0MUcwSAAaQBuAHMAdABhAGwAbAAtAHcAaQBuAGQAbwB3AHMALgBjAG0AZAB8uSAA5LLcwiAAVLMUvnTQrblY1TjBlMYuACIALAAgACcA9bzAySjGIAAkwVjOJwApAA==
  exit /b 3
)
fltmc >nul 2>&1
if %errorlevel% neq 0 (
  if not "%~1"=="" (
    echo Open PowerShell as administrator and run this command again.
    pause
    exit /b 1
  )
  goto elevate
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0selfhost\install-windows.ps1" %*
set result=%errorlevel%
echo.
if not defined BOKJION_CHECK pause
exit /b %result%

:elevate
rem The path travels in a variable: quotes, spaces and Korean folder names stay intact.
set "BOKJION_SELF=%~f0"
powershell -NoProfile -Command "Start-Process -FilePath $env:BOKJION_SELF -Verb RunAs"
exit /b
