@echo off
rem Bokjion installer: asks for administrator rights, then runs selfhost\install-windows.ps1
rem On its own (or inside a ZIP that was not unpacked) it downloads the program first.
rem Korean messages are UTF-8 at the end of this file and need code page 65001.
chcp 65001 >nul
fltmc >nul 2>&1
if %errorlevel% neq 0 goto elevate
rem Started from PowerShell 7, its module path would hide the built-in commands of Windows PowerShell.
set "PSModulePath="
if not exist "%~dp0selfhost\install-windows.ps1" goto download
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

:download
echo.
echo  복지온을 받고 있습니다. 이 창을 닫지 말고 기다려 주세요.
echo.
if not defined BOKJION_ZIP set "BOKJION_ZIP=https://github.com/dawith-ai/bokjion-office/archive/refs/heads/main.zip"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; $w=Join-Path $env:SystemRoot ('Temp\bokjion-'+[guid]::NewGuid()); $code=4; try { [Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor 3072; New-Item -ItemType Directory $w | Out-Null; icacls $w /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null; if ($LASTEXITCODE) { throw 'icacls' }; Invoke-WebRequest $env:BOKJION_ZIP -OutFile ($w+'\a.zip') -UseBasicParsing; Expand-Archive ($w+'\a.zip') ($w+'\a'); $s=(Get-Item ($w+'\a\*\selfhost\install-windows.ps1')).FullName; $code=1; if ($env:BOKJION_CHECK) { & $s -NoBrowser } else { & $s }; $code=$LASTEXITCODE } catch { Write-Host $_.Exception.Message } finally { Remove-Item $w -Recurse -Force -ErrorAction SilentlyContinue }; exit $code"
set result=%errorlevel%
if %result% equ 4 echo.
if %result% equ 4 echo  복지온을 받지 못했습니다. 인터넷이 되는지 보고 이 파일을 다시 더블클릭해 주세요.
echo.
if not defined BOKJION_CHECK pause
exit /b %result%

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
