# 복지온 Windows 설치와 업데이트. install-windows.cmd를 더블클릭하면 실행됩니다.
# 하는 일: Node.js 확인, C:\bokjion에 복사, 컴퓨터를 켤 때 자동 시작 등록, 바탕 화면 바로가기.
# 다시 실행하면 프로그램만 새 버전으로 바꾸고 data 폴더(기관 자료)는 건드리지 않습니다.
param(
  [string]$Target = 'C:\bokjion',
  [string]$Address = '',      # 예: https://office.example.org
  [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$source = Split-Path -Parent $PSScriptRoot
$parts = 'lib', 'public', 'selfhost', 'drizzle'
$task = 'bokjion'
$service = '*S-1-5-19'        # LOCAL SERVICE. 계정 이름은 Windows 언어마다 달라 번호로 쓴다.

function Stop-WithMessage($text) { Write-Host ''; Write-Host $text -ForegroundColor Red; exit 1 }
function Invoke-Checked($file, [string[]]$arguments, [int]$highest = 0) {
  & $file @arguments | Out-Null
  if ($LASTEXITCODE -gt $highest) { throw "$file 실행에 실패했습니다. (코드 $LASTEXITCODE)" }
}
function Find-Node {
  $places = @("$env:ProgramFiles\nodejs\node.exe")
  $command = Get-Command node -ErrorAction SilentlyContinue
  if ($command) { $places += $command.Source }
  foreach ($place in $places) {
    if (-not (Test-Path $place)) { continue }
    $major = [int]((& $place --version) -replace '^v(\d+)\..*$', '$1')
    # 개인 폴더의 Node.js는 자동 시작 계정이 실행할 수 없고, 그 사용자가 바꿔치기할 수도 있다.
    if ($major -ge 24 -and $place -notlike "$env:SystemDrive\Users\*") { return $place }
  }
  return $null
}

$identity = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Stop-WithMessage '관리자 권한이 필요합니다. install-windows.cmd를 더블클릭하고 "예"를 눌러 주세요.'
}
$Address = $Address.TrimEnd('/').ToLowerInvariant()
if ($Address -and $Address -notmatch '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d+)?$' -or $Address -like '*:443') { Stop-WithMessage '주소는 https://office.example.org 처럼 넣어 주세요.' }

if (-not [Environment]::Is64BitOperatingSystem) { Stop-WithMessage '32비트 Windows에는 설치할 수 없습니다. 64비트 Windows 컴퓨터를 쓰거나 docs/install-cloud.md의 빌린 서버 설치를 이용해 주세요.' }

Write-Host '1/5  Node.js 확인'
$node = Find-Node
if (-not $node) {
  Write-Host '     Node.js를 설치합니다. 몇 분 걸릴 수 있습니다.'
  $restart = $false
  $work = Join-Path ([IO.Path]::GetTempPath()) ('bokjion-' + [guid]::NewGuid())
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = 'SilentlyContinue'    # 진행 막대를 그리면 내려받기가 몇 배 느려진다.
    $cpu = 'x64'; if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { $cpu = 'arm64' }
    New-Item -ItemType Directory $work | Out-Null
    $site = 'https://nodejs.org/dist/latest-v24.x'
    Invoke-WebRequest "$site/SHASUMS256.txt" -OutFile "$work\sums.txt" -UseBasicParsing
    $line = (Select-String -Path "$work\sums.txt" -Pattern "^([0-9a-f]{64})\s+(node-v24[0-9.]*-$cpu\.msi)$").Matches[0]
    Invoke-WebRequest "$site/$($line.Groups[2].Value)" -OutFile "$work\node.msi" -UseBasicParsing
    if ((Get-FileHash "$work\node.msi" -Algorithm SHA256).Hash -ne $line.Groups[1].Value) { throw '받은 파일이 온전하지 않습니다.' }
    $setup = Start-Process msiexec.exe -ArgumentList '/i', "`"$work\node.msi`"", '/qn', '/norestart' -Wait -PassThru
    if ($setup.ExitCode -notin 0, 3010) { throw "설치 코드 $($setup.ExitCode)" }
    $restart = $setup.ExitCode -eq 3010
  } catch { Write-Host "     자동으로 설치하지 못했습니다: $($_.Exception.Message)" }
  finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
  $node = Find-Node
  if (-not $node -and $restart) { Stop-WithMessage 'Node.js를 설치했습니다. 컴퓨터를 다시 시작한 뒤 install-windows.cmd를 한 번 더 실행해 주세요.' }
}
if (-not $node) { Stop-WithMessage '모든 사용자용 Node.js 24 이상이 필요합니다. https://nodejs.org/ko/download 에서 설치한 뒤 다시 실행해 주세요.' }

Write-Host "2/5  $Target 에 복사"
foreach ($part in $parts) { if (-not (Test-Path -LiteralPath (Join-Path $source $part))) { Stop-WithMessage "$part 폴더가 없습니다. ZIP 파일의 압축을 모두 푼 뒤 다시 실행해 주세요." } }
$installed = Test-Path (Join-Path $Target 'selfhost\server.mjs')
if ((Test-Path $Target) -and ((Get-Item $Target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { Stop-WithMessage "$Target 이 다른 폴더로 연결되어 있습니다. 지운 뒤 다시 실행해 주세요." }
if ((Test-Path $Target) -and -not $installed -and (Get-ChildItem $Target -Force | Select-Object -First 1)) {
  Stop-WithMessage "$Target 폴더에 다른 파일이 있습니다. 폴더를 비우거나 -Target 으로 다른 위치를 정해 주세요."
}
$old = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
if ($old) {
  Stop-ScheduledTask -TaskName $task
  for ($i = 0; $i -lt 20 -and (Get-ScheduledTask -TaskName $task).State -eq 'Running'; $i++) { Start-Sleep -Milliseconds 500 }
}
if (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue) {
  Stop-WithMessage '다른 프로그램이 8080번을 쓰고 있습니다. 전에 켜 둔 복지온 창이 있으면 닫고 다시 실행해 주세요.'
}
# 프로그램은 읽기만, 자료 폴더는 서버와 관리자만 읽고 쓴다.
# 다른 사용자가 미리 만든 폴더일 수 있으므로 소유자와 권한을 먼저 되돌린 뒤에 복사한다.
$data = Join-Path $Target 'data'
New-Item -ItemType Directory -Force $data | Out-Null
Invoke-Checked icacls @($Target, '/setowner', '*S-1-5-32-544', '/T', '/C', '/Q')
Invoke-Checked icacls @($Target, '/reset', '/T', '/C', '/Q')
Invoke-Checked icacls @($Target, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', "${service}:(OI)(CI)RX")
Invoke-Checked icacls @($data, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', "${service}:(OI)(CI)M")
$same = (Resolve-Path -LiteralPath $source).Path.TrimEnd('\') -eq (Resolve-Path $Target).Path.TrimEnd('\')
if (-not $same) {
  foreach ($folder in $parts) {
    Invoke-Checked robocopy @((Join-Path $source $folder), (Join-Path $Target $folder), '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') 7
  }
  foreach ($file in 'package.json', 'LICENSE') { Copy-Item -LiteralPath (Join-Path $source $file) $Target -Force }
}

Write-Host '3/5  기관 자료 확인'
# npm start로 쓰던 폴더에서 처음 설치하면 그 자료를 복사해 이어 쓴다. 원래 자료는 그대로 둔다.
$moved = $false
if (-not $same -and (Test-Path -LiteralPath (Join-Path $source 'data\welfare.sqlite')) -and -not (Test-Path (Join-Path $data 'welfare.sqlite'))) {
  Get-ChildItem -LiteralPath (Join-Path $source 'data') -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName $data -Recurse -Force }
  $moved = $true
  Write-Host '     이 폴더에서 쓰던 기관 자료를 복사했습니다.'
}

Write-Host '4/5  자동 시작 등록'
# 주소는 자료 폴더의 설정 파일에 적는다. 다시 적지 않으면 전에 등록한 주소를 그대로 쓴다.
$config = Join-Path $Target 'data\bokjion.env'
if ($Address) { Set-Content -Path $config -Value "WELFARE_PUBLIC_ORIGIN=$Address" -Encoding Ascii }
elseif (Test-Path $config) { $Address = (Select-String -Path $config -Pattern '^WELFARE_PUBLIC_ORIGIN=(.+)$').Matches[0].Groups[1].Value }
$action = New-ScheduledTaskAction -Execute $node -Argument '--env-file-if-exists=data/bokjion.env selfhost/server.mjs' -WorkingDirectory $Target
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $task

Write-Host '5/5  켜졌는지 확인'
$local = 'http://127.0.0.1:8080'
$ready = $false
for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
  # 주소를 등록한 서버는 다른 주소로 온 요청을 400으로 답한다. 그것도 켜진 것이다.
  try { Invoke-WebRequest "$local/auth/login" -UseBasicParsing -TimeoutSec 3 | Out-Null; $ready = $true }
  catch { if ($_.Exception.Response) { $ready = $true } else { Start-Sleep -Milliseconds 500 } }
}
if (-not $ready) {
  Stop-WithMessage "복지온이 켜지지 않았습니다. 8080번을 쓰는 다른 프로그램이 있는지 보고, 관리자 PowerShell에서 아래 명령으로 오류를 확인해 주세요.`n  cd $Target; node --env-file-if-exists=data/bokjion.env selfhost/server.mjs"
}

$open = $local; if ($Address) { $open = $Address }
$shortcut = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) '복지온.url'
Set-Content -Path $shortcut -Value "[InternetShortcut]`r`nURL=$open/" -Encoding Default

Write-Host ''
$code = Join-Path $Target 'data\setup-code.txt'
if (Test-Path $code) {
  Write-Host "설치했습니다. 열리는 화면에 이 설정 코드를 넣으세요:  $((Get-Content $code -Raw).Trim())" -ForegroundColor Green
  $open = "$open/auth/setup"
} elseif ($moved) { Write-Host '쓰던 기관 자료로 이어서 쓸 수 있습니다. 전처럼 로그인하세요.' -ForegroundColor Green }
elseif ($installed) { Write-Host '새 버전으로 바꿨습니다. 기관 자료는 그대로입니다.' -ForegroundColor Green }
else { Write-Host '설치했습니다.' -ForegroundColor Green }
Write-Host "주소: $open"
Write-Host "자료: $Target\data   자동 백업: $Target\data\backups"
Write-Host '이 컴퓨터가 절전 모드에 들어가면 다른 직원이 쓸 수 없습니다. Windows 설정에서 절전을 꺼 주세요.'
if (-not $NoBrowser) { Start-Process $open }
