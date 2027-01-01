# 복지온 Windows 설치와 업데이트. install-windows.cmd를 더블클릭하면 실행됩니다.
# 하는 일: Node.js 확인, C:\bokjion에 복사, 컴퓨터를 켤 때 자동 시작 등록, 바탕 화면 바로가기.
# 다시 실행하면 프로그램만 새 버전으로 바꾸고 data 폴더(기관 자료)는 건드리지 않습니다.
param(
  [string]$Target = 'C:\bokjion',
  [string]$Address = '',      # 예: https://office.example.org
  [switch]$NoBrowser,
  [switch]$Staff              # 묻지 않고 직원 접속까지 준비한다.
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$source = Split-Path -Parent $PSScriptRoot
$parts = 'lib', 'public', 'selfhost', 'drizzle'
$task = 'bokjion'
$service = '*S-1-5-19'        # LOCAL SERVICE. 계정 이름은 Windows 언어마다 달라 번호로 쓴다.

function Stop-WithMessage($text) { Write-Host ''; Write-Host $text -ForegroundColor Red; exit 1 }
trap { Stop-WithMessage "설치를 마치지 못했습니다. 이 파일을 다시 두 번 눌러 주세요.`n(전산 담당자용: $($_.Exception.Message))" }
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

# 직원이 다른 기기에서 여는 HTTPS 주소를 Tailscale Funnel로 만든다. 도메인과 공유기 설정이 필요 없고, 직원은 아무것도 설치하지 않는다.
# 이 도구가 경고를 적어도 멈추지 않게 한다.
function Get-ToolText($tool, [string[]]$arguments) { $ErrorActionPreference = 'Continue'; & $tool @arguments 2>$null | Out-String }
function Get-TailscaleStatus($tool) { try { Get-ToolText $tool @('status', '--json') | ConvertFrom-Json } catch { $null } }
# 로그인이나 허용이 필요하면 도구가 주소를 적고 기다린다. 그 주소를 브라우저로 열어 준다.
function Invoke-WithBrowser($tool, [string]$arguments, $folder) {
  $out = Join-Path $folder ([guid]::NewGuid()); $err = "$out.err"
  $run = Start-Process $tool -ArgumentList $arguments -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -PassThru
  $null = $run.Handle; $seen = ''
  for ($i = 0; $i -lt 900 -and -not $run.HasExited; $i++) {
    $text = (Get-Content $out, $err -Raw -ErrorAction SilentlyContinue) -join ' '
    if ($text -match 'https://login\.tailscale\.com/[^\s"]+' -and $Matches[0] -ne $seen) {
      $seen = $Matches[0]
      Write-Host "     브라우저가 열리면 로그인하거나 허용하는 단추를 누르세요. 두 번 열릴 수 있습니다. 열리지 않으면 이 주소를 여세요: $seen" -ForegroundColor Yellow
      if (-not $NoBrowser) { Start-Process $seen }
    }
    Start-Sleep -Seconds 1
  }
  if (-not $run.HasExited) { $run.Kill(); throw '15분 동안 허용되지 않았습니다.' }
  if ($run.ExitCode -ne 0) { throw ((Get-Content $err -Raw -ErrorAction SilentlyContinue) + " (코드 $($run.ExitCode))") }
}
function Connect-Staff([bool]$again) {
  $tool = "$env:ProgramFiles\Tailscale\tailscale.exe"
  $work = Join-Path $env:SystemRoot ('Temp\bokjion-' + [guid]::NewGuid())
  New-Item -ItemType Directory $work | Out-Null
  try {
    # 다른 사용자가 설치 파일을 바꿔치지 못하게 한다.
    Invoke-Checked icacls @($work, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F')
    if (-not (Test-Path $tool)) {
      Write-Host '     연결 프로그램(Tailscale)을 받습니다. 몇 분 걸릴 수 있습니다.'
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      $ProgressPreference = 'SilentlyContinue'
      $cpu = 'amd64'; if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { $cpu = 'arm64' }
      $site = 'https://pkgs.tailscale.com/stable'
      $file = (Invoke-WebRequest "$site/?mode=json" -UseBasicParsing).Content | ConvertFrom-Json | ForEach-Object { $_.MSIs.$cpu }
      Invoke-WebRequest "$site/$file" -OutFile "$work\t.msi" -UseBasicParsing
      $sign = Get-AuthenticodeSignature "$work\t.msi"
      if ($sign.Status -ne 'Valid' -or $sign.SignerCertificate.Subject -notmatch 'O="?Tailscale Inc') { throw '받은 파일이 온전하지 않습니다.' }
      $setup = Start-Process msiexec.exe -ArgumentList '/i', "`"$work\t.msi`"", '/qn', '/norestart', 'TS_NOLAUNCH=1', 'TS_UNATTENDEDMODE=always' -Wait -PassThru
      if ($setup.ExitCode -notin 0, 3010) { throw "설치 코드 $($setup.ExitCode)" }
    }
    # 방금 설치했으면 켜질 때까지 잠시 기다린다.
    for ($i = 0; $i -lt 30 -and -not ($status = Get-TailscaleStatus $tool); $i++) { Start-Sleep -Seconds 1 }
    if (-not $status -or $status.BackendState -ne 'Running') { Invoke-WithBrowser $tool 'up --unattended --hostname=bokjion' $work }
    else { Invoke-Checked $tool @('set', '--unattended') }
    # 이 컴퓨터에서 이미 다른 것을 공개하고 있으면 덮어쓰지 않는다.
    $shared = Get-ToolText $tool @('serve', 'status', '--json')
    if ($shared -match '"Proxy"' -and $shared -notmatch '"http://(127\.0\.0\.1|localhost):8080"') { throw '이 컴퓨터의 Tailscale을 이미 다른 일에 쓰고 있습니다.' }
    # 다시 로그인할 때, 기관 안에서만 열리게 해 둔 주소는 인터넷에 열지 않는다.
    if (-not ($again -and $shared -match '"Proxy"' -and $shared -notmatch '"AllowFunnel"')) { Invoke-WithBrowser $tool 'funnel --bg --yes 8080' $work }
    $name = "$((Get-TailscaleStatus $tool).Self.DNSName)".TrimEnd('.').ToLowerInvariant()
    if ($name -notmatch '^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$') { throw '주소를 받지 못했습니다.' }
    # 이 컴퓨터가 잠들면 직원이 들어올 수 없다.
    foreach ($kind in 'standby-timeout-ac', 'hibernate-timeout-ac') { & powercfg.exe /change $kind 0 | Out-Null }
    return "https://$name"
  } finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
}

$identity = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Stop-WithMessage '관리자 권한이 필요합니다. 설치 파일을 두 번 누르고 "예"를 눌러 주세요.'
}
$Address = $Address.TrimEnd('/').ToLowerInvariant()
if ($Address -and $Address -notmatch '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d+)?$' -or $Address -like '*:443') { Stop-WithMessage '주소는 https://office.example.org 처럼 넣어 주세요.' }

if (-not [Environment]::Is64BitOperatingSystem) { Stop-WithMessage '32비트 Windows에는 설치할 수 없습니다. 64비트 Windows 컴퓨터를 쓰거나 docs/install-cloud.md의 빌린 서버 설치를 이용해 주세요.' }

# 두 번 눌러 창이 둘 뜨면 하나만 설치한다. 먼저 하던 창이 꺼졌으면 이어받는다.
$lock = New-Object Threading.Mutex($false, 'Global\bokjion-install')
$mine = try { $lock.WaitOne(0) } catch { $_.Exception.GetBaseException() -is [Threading.AbandonedMutexException] }
if (-not $mine) { Stop-WithMessage '다른 창에서 이미 설치하고 있습니다. 이 창은 닫고 그 창을 기다려 주세요.' }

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
  if (-not $node -and $restart) { Stop-WithMessage 'Node.js를 설치했습니다. 컴퓨터를 다시 시작한 뒤 설치 파일을 한 번 더 두 번 눌러 주세요.' }
}
if (-not $node) { Stop-WithMessage '모든 사용자용 Node.js 24 이상이 필요합니다. https://nodejs.org/ko/download 에서 설치한 뒤 다시 실행해 주세요.' }

foreach ($part in $parts) { if (-not (Test-Path -LiteralPath (Join-Path $source $part))) { Stop-WithMessage "$part 폴더가 없습니다. 설치 파일을 새로 받아 다시 두 번 눌러 주세요." } }
$installed = Test-Path (Join-Path $Target 'selfhost\server.mjs')
if ((Test-Path $Target) -and ((Get-Item $Target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { Stop-WithMessage "$Target 이 다른 폴더로 연결되어 있습니다. 지운 뒤 다시 실행해 주세요." }
# 설치하다 창을 닫으면 복지온 폴더 몇 개만 남는다. 그때는 이어서 설치한다.
# 관리자 권한으로 만든 기본 폴더이고, 모르는 파일이나 다른 곳으로 연결된 폴더가 없고 자료 폴더가 비었을 때만 그렇게 본다. 다른 사용자가 미리 넣어 둔 자료를 쓰지 않기 위해서다.
$left = @(if (Test-Path $Target) { Get-ChildItem $Target -Force })
$own = $parts + 'data', 'package.json', 'LICENSE'
$half = $left -and $Target -eq 'C:\bokjion' -and (Get-Acl $Target).GetOwner([Security.Principal.SecurityIdentifier]).Value -eq 'S-1-5-32-544' -and
  -not ($left | Where-Object { $own -notcontains $_.Name -or $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) -and
  -not (Get-ChildItem (Join-Path $Target 'data') -Force -ErrorAction SilentlyContinue | Select-Object -First 1)
if ($left -and -not $installed -and -not $half) {
  Stop-WithMessage "$Target 폴더에 다른 파일이 있습니다. 폴더를 비우거나 -Target 으로 다른 위치를 정해 주세요."
}
$old = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
$busy = '다른 프로그램이 8080번을 쓰고 있습니다. 전에 켜 둔 복지온 창이 있으면 닫고 다시 실행해 주세요.'
# 다른 프로그램을 인터넷에 열지 않도록 직원 접속보다 먼저 확인한다.
if (-not ($old -and $old.State -eq 'Running') -and (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue)) { Stop-WithMessage $busy }

Write-Host '2/5  직원 접속'
# 로그인하다 창을 닫아도 쓰던 복지온이 꺼지지 않게, 서버를 멈추기 전에 한다.
# 주소는 자료 폴더의 설정 파일에 적는다. 다시 적지 않으면 전에 등록한 주소를 그대로 쓴다.
$config = Join-Path $Target 'data\bokjion.env'
$given = $Address
# npm start로 쓰던 폴더에서 옮겨 오면 그 폴더의 설정을 본다.
$known = $config; if (-not $installed -and -not (Test-Path $known)) { $known = Join-Path $source 'data\bokjion.env' }
if (-not $Address -and (Test-Path -LiteralPath $known)) { Select-String -LiteralPath $known -Pattern '^WELFARE_PUBLIC_ORIGIN=(.+)$' | ForEach-Object { $Address = $_.Matches[0].Groups[1].Value } }
$connect = [bool]$Staff
if (-not $given -and $Address -like '*.ts.net') {
  # 로그인은 여섯 달쯤 뒤 풀린다. 설치 파일을 다시 누르면 다시 로그인한다.
  $tool = "$env:ProgramFiles\Tailscale\tailscale.exe"
  $connect = -not (Test-Path $tool) -or (Get-TailscaleStatus $tool).BackendState -ne 'Running'
} elseif (-not $Address -and -not $NoBrowser -and -not $Staff) {
  Add-Type -AssemblyName System.Windows.Forms
  $question = "직원도 각자 휴대전화와 컴퓨터로 쓰나요?`n`n[예]  브라우저가 열리면 구글 계정으로 로그인하고 허용을 누릅니다.`n[아니요]  이 컴퓨터에서만 씁니다. 나중에 이 파일을 다시 눌러 바꿀 수 있습니다.`n`n예를 누르면 인터넷에서 열리는 주소가 생깁니다. 비밀번호를 길게 정하세요.`n직원이 언제든 들어올 수 있게 이 컴퓨터가 잠들지 않게 합니다."
  $front = New-Object Windows.Forms.Form -Property @{ TopMost = $true }
  $connect = [Windows.Forms.MessageBox]::Show($front, $question, '복지온', 'YesNo', 'Question') -eq 'Yes'
}
$late = $false
if ($connect) {
  try { $Address = Connect-Staff ([bool]$Address); $late = $true }
  catch {
    if ($Address) { Write-Host '     로그인을 마치지 못했습니다. 이 파일을 다시 두 번 누르고 로그인해야 복지온이 열립니다.' -ForegroundColor Yellow }
    else { Write-Host '     직원 접속은 아직 준비하지 못했습니다. 이 컴퓨터에서는 쓸 수 있습니다. 이 파일을 다시 두 번 누르면 이어서 합니다.' -ForegroundColor Yellow }
    Write-Host "     (전산 담당자용: $($_.Exception.Message))"
  }
}

Write-Host "3/5  $Target 에 복사"
if ($old) {
  # 복사하는 동안 1분마다 다시 켜지지 않게 한다. 여기서 멈추더라도 컴퓨터를 다시 켜면 켜진다. 4/5에서 새로 등록한다.
  Set-ScheduledTask -TaskName $task -Trigger (New-ScheduledTaskTrigger -AtStartup) | Out-Null
  Stop-ScheduledTask -TaskName $task
  for ($i = 0; $i -lt 20 -and (Get-ScheduledTask -TaskName $task).State -eq 'Running'; $i++) { Start-Sleep -Milliseconds 500 }
}
if (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue) { Stop-WithMessage $busy }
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

# npm start로 쓰던 폴더에서 처음 설치하면 그 자료를 복사해 이어 쓴다. 원래 자료는 그대로 둔다.
$moved = $false
if (-not $same -and (Test-Path -LiteralPath (Join-Path $source 'data\welfare.sqlite')) -and -not (Test-Path (Join-Path $data 'welfare.sqlite'))) {
  Get-ChildItem -LiteralPath (Join-Path $source 'data') -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName $data -Recurse -Force }
  $moved = $true
  Write-Host '     이 폴더에서 쓰던 기관 자료를 복사했습니다.'
}

Write-Host '4/5  자동 시작'
if ($Address) { Set-Content -Path $config -Value "WELFARE_PUBLIC_ORIGIN=$Address" -Encoding Ascii }
$action = New-ScheduledTaskAction -Execute $node -Argument '--env-file-if-exists=data/bokjion.env selfhost/server.mjs' -WorkingDirectory $Target
# 작업 스케줄러의 '실패하면 다시 시작'은 켜진 뒤 갑자기 죽은 서버를 살리지 않는다. 1분마다 확인해서 꺼져 있을 때만 켠다.
$trigger = @((New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)))
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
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
  Stop-WithMessage "복지온이 켜지지 않았습니다. 8080번을 쓰는 다른 프로그램이 있는지 보고, 관리자 PowerShell에서 아래 명령으로 오류를 확인해 주세요.`n  Disable-ScheduledTask $task; Stop-ScheduledTask $task; cd $Target; node --env-file-if-exists=data/bokjion.env selfhost/server.mjs`n고친 뒤에는 이 설치 파일을 다시 두 번 눌러 주세요."
}

$open = $local; if ($Address) { $open = $Address }
if ($late -and -not $NoBrowser) {
  Write-Host '     직원이 쓸 주소를 여는 중입니다. 처음에는 몇 분 걸릴 수 있습니다.'
  $ready = $false
  for ($i = 0; $i -lt 40 -and -not $ready; $i++) { try { Invoke-WebRequest "$open/auth/login" -UseBasicParsing -TimeoutSec 10 | Out-Null; $ready = $true } catch { Start-Sleep -Seconds 5 } }
  if (-not $ready) { Write-Host "     주소가 아직 열리지 않습니다. 열린 브라우저 창을 그대로 두고 10분쯤 뒤 새로고침(F5)해 주세요." -ForegroundColor Yellow }
}
$shortcut = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) '복지온.url'
Set-Content -Path $shortcut -Value "[InternetShortcut]`r`nURL=$open/" -Encoding Default

Write-Host ''
$code = Join-Path $Target 'data\setup-code.txt'
if (Test-Path $code) {
  $secret = (Get-Content $code -Raw).Trim()
  Write-Host '설치했습니다. 열리는 화면에 기관 이름과 내 정보를 넣으세요.' -ForegroundColor Green
  Write-Host "설정 코드(저절로 들어갑니다): $secret"
  $first = "$open/auth/setup#code=$secret"
} elseif ($moved) { Write-Host '쓰던 기관 자료로 이어서 쓸 수 있습니다. 전처럼 로그인하세요.' -ForegroundColor Green }
elseif ($installed) { Write-Host '새 버전으로 바꿨습니다. 기관 자료는 그대로입니다.' -ForegroundColor Green }
else { Write-Host '설치했습니다.' -ForegroundColor Green }
Write-Host "주소: $open"
Write-Host "자료: $Target\data   자동 백업: $Target\data\backups"
if ($Address) { Write-Host '업무시간에는 이 컴퓨터를 켜 두세요. 꺼지면 직원이 들어올 수 없습니다.' }
Write-Host ''
if ($connect -and $Address -and -not $late) { Write-Host '이 창을 닫고, 설치 파일을 다시 두 번 눌러 로그인해 주세요.' -ForegroundColor Yellow }
else { Write-Host '다 됐습니다. 이 창은 닫아도 복지온은 계속 켜져 있습니다.' }
if (-not $NoBrowser) { if ($first) { Start-Process $first } else { Start-Process $open } }
exit 0
