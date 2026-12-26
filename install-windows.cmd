@echo off
rem Bokjion installer: asks for administrator rights, then runs selfhost\install-windows.ps1
rem Korean messages are UTF-8 at the end of this file and need code page 65001.
chcp 65001 >nul
if not exist "%~dp0selfhost\install-windows.ps1" goto packed
fltmc >nul 2>&1
if %errorlevel% neq 0 goto elevate
rem Started from PowerShell 7, its module path would hide the built-in commands of Windows PowerShell.
set "PSModulePath="
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0selfhost\install-windows.ps1" %*
set result=%errorlevel%
echo.
if not defined BOKJION_CHECK pause
exit /b %result%

:elevate
if not "%~1"=="" goto asadmin
rem The path travels in a variable: quotes, spaces and Korean folder names stay intact.
set "BOKJION_SELF=%~f0"
powershell -NoProfile -Command "try { Start-Process -FilePath $env:BOKJION_SELF -Verb RunAs -ErrorAction Stop } catch { exit 1 }"
if %errorlevel% neq 0 goto denied
exit /b 0

:packed
echo.
echo  압축을 먼저 풀어 주세요.
echo.
echo  받은 ZIP 파일을 마우스 오른쪽 단추로 누르고 "압축 풀기"를 고른 뒤,
echo  풀린 폴더에서 install-windows.cmd를 다시 더블클릭하세요.
echo.
if not defined BOKJION_CHECK pause
exit /b 3

:denied
echo.
echo  설치하지 않았습니다. 이 컴퓨터를 바꿔도 되는지 묻는 창에서 "예"를 눌러야 합니다.
echo  관리자 암호를 물으면 컴퓨터를 관리하는 분에게 부탁하세요.
echo.
pause
exit /b 1

:asadmin
echo.
echo  PowerShell을 관리자 권한으로 열고 같은 명령을 다시 실행해 주세요.
echo.
pause
exit /b 1
