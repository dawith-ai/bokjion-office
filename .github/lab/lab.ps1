param([string]$Part)
$ErrorActionPreference = 'Continue'; [Console]::OutputEncoding = [Text.Encoding]::UTF8
$out = (New-Item -ItemType Directory -Force "$env:RUNNER_TEMP\lab").FullName; $script:bad = 0; $script:n = 0
function Say($t) { $t; Add-Content "$out\result.txt" $t -Encoding utf8 }
function Check($ok, $what, $seen = '') { if ($ok) { Say "확인: $what" } else { $script:bad++; Say "문제: $what | $seen" } }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
function Shot($name) {
  $script:n++
  try {
    $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; $g = [Drawing.Graphics]::FromImage($i)
    $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $i.Save(("$out\{0:00}-$name.png" -f $script:n)); $g.Dispose(); $i.Dispose()
  } catch { Say "사진 실패 $name : $($_.Exception.Message)" }
}
$root = [Windows.Automation.AutomationElement]::RootElement; $any = [Windows.Automation.Condition]::TrueCondition
function Tops { @($root.FindAll('Children', $any)) }
function Titles { (Tops | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) -join ' / ' }
Add-Type -Name Mouse -Namespace Lab -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);'
function Press($window, $pattern) {
  foreach ($w in Tops) {
    if ($w.Current.Name -notmatch $window) { continue }
    foreach ($e in $w.FindAll('Descendants', $any)) {
      if ($e.Current.Name -match $pattern) { $r = $e.Current.BoundingRectangle; if ($r.Width -gt 0) { [Lab.Mouse]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null; Start-Sleep -Milliseconds 300; [Lab.Mouse]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [Lab.Mouse]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); return 'ok' } }
    }
  }
}
function NoNode { Get-ItemProperty HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\* | Where-Object DisplayName -eq 'Node.js' | ForEach-Object { Start-Process msiexec.exe "/x $($_.PSChildName) /qn /norestart" -Wait }; "Node.js 남음: $(Test-Path "$env:ProgramFiles\nodejs\node.exe")" }
function Up { try { (Invoke-WebRequest http://127.0.0.1:8080/auth/login -TimeoutSec 3 -SkipHttpErrorCheck).StatusCode -gt 0 } catch { $false } }
function WaitUp($s) { $t = Get-Date; while (((Get-Date) - $t).TotalSeconds -lt $s) { if (Up) { return [int]((Get-Date) - $t).TotalSeconds }; Start-Sleep 1 }; return -1 }
$node = "$env:ProgramFiles\nodejs\node.exe"
$w = Get-CimInstance Win32_OperatingSystem; Say "$($w.Caption) $($w.Version) $env:PROCESSOR_ARCHITECTURE / 화면 $([Windows.Forms.Screen]::PrimaryScreen.Bounds.Size) / 언어 $((Get-UICulture).Name) / 코드페이지 $((Get-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\Nls\CodePage).ACP)"
Say "UAC $((Get-ItemProperty HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System).EnableLUA) / SmartScreen $((Get-ItemProperty HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer).SmartScreenEnabled) / 탐색기 $(@(Get-Process explorer -ErrorAction SilentlyContinue).Count)"
Say (NoNode)

if ($Part -eq 'people') {
  Get-Process WWAHost, UserOOBEBroker -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3
  New-Item HKLM:\SOFTWARE\Policies\Microsoft\Edge -Force | Out-Null; Set-ItemProperty HKLM:\SOFTWARE\Policies\Microsoft\Edge ApplicationLocaleValue ko; Set-ItemProperty HKLM:\SOFTWARE\Policies\Microsoft\Edge HideFirstRunExperience 1 -Type DWord; Set-ItemProperty HKLM:\SOFTWARE\Policies\Microsoft\Edge TranslateEnabled 0 -Type DWord
  Shot 'desktop'
  $down = "$env:USERPROFILE\Downloads"; New-Item -ItemType Directory -Force $down | Out-Null
  Start-Process msedge '--no-first-run --force-renderer-accessibility --lang=ko --start-maximized https://bokjion-demo.vercel.app/demo/start.html'; Start-Sleep 15; Shot 'start-page'
  Press 'Edge' '^복지온 받기$' | Out-Null; Start-Sleep 12; Shot 'edge-download'; Say "창: $(Titles)"
  Say "엣지 단추와 글: $((Tops | Where-Object { $_.Current.Name -match 'Edge|다운로드' } | ForEach-Object { $_.FindAll('Descendants', $any) } | ForEach-Object { $_.Current.Name } | Where-Object { $_ -match '유지|삭제|손상|설치\.cmd|Keep' } | Select-Object -Unique) -join ' | ')"; Press 'Edge|다운로드|Downloads' '^(유지|Keep)$' | Out-Null; Start-Sleep 5; Shot 'edge-kept'
  $got = Get-ChildItem $down -Force; Say "다운로드 폴더: $(($got | ForEach-Object Name) -join ', ')"
  $file = $got | Where-Object Name -match '^복지온 설치.*\.cmd$' | Select-Object -First 1
  Check $file '유지를 누르면 한글 이름으로 저장됨' (($got | ForEach-Object Name) -join ', ')
  if (-not $file) { curl.exe -s -o "$down\복지온 설치.cmd" https://bokjion-demo.vercel.app/install-windows.cmd; Set-Content -LiteralPath "$down\복지온 설치.cmd" -Stream Zone.Identifier "[ZoneTransfer]`r`nZoneId=3`r`nHostUrl=https://bokjion-demo.vercel.app/install-windows.cmd"; $file = Get-Item "$down\복지온 설치.cmd" }
  Say "인터넷 표시: $((Get-Content -LiteralPath $file.FullName -Stream Zone.Identifier -ErrorAction SilentlyContinue) -join ' ')"
  Get-Process msedge -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2
  # 탐색기에서 두 번 누른 것과 같다.
  explorer.exe $file.FullName; $start = Get-Date; $seen = ''; $asked = $false; $done = $false
  while (((Get-Date) - $start).TotalSeconds -lt 240) {
    Start-Sleep 3; $now = Titles
    if ($now -ne $seen) { $seen = $now; $s = [int]((Get-Date) - $start).TotalSeconds; Say "${s}초 창: $now"; Shot 'install' }
    if ($now -match 'Open File|파일 열기|Windows protected|SmartScreen') { Shot 'warning'; $p = Press 'Open File|파일 열기|protected|SmartScreen' '^(Run|실행|Run anyway|More info|추가 정보)(\(.\))?$'; Say "경고창에서 누름: $p" }
    if (-not $asked -and (Tops | Where-Object { $_.Current.Name -eq '복지온' })) { Start-Sleep 1; Shot 'question'; $p = Press '^복지온$' '^(No|아니요|&No)'; Say "질문 창에서 누름: $p"; $asked = [bool]$p; Start-Sleep 3 }
    if ($asked -and (Up) -and (Titles) -match '첫 관리자') { Start-Sleep 12; $done = $true; break }
  }
  Say "두 번 누르고 화면이 열릴 때까지 $([int]((Get-Date) - $start).TotalSeconds)초"; Shot 'after-install'; Say "창: $(Titles)"
  Check $asked '직원 접속을 묻는 창이 뜸'; Check $done '끝나면 브라우저가 열림'; Check (Up) '복지온이 켜짐'
  Check (Test-Path C:\bokjion\data\setup-code.txt) '설정 코드 있음'
  Get-Process msedge, chrome, firefox -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2; Shot 'console-after'
  # 바탕 화면 바로가기
  $link = "$env:PUBLIC\Desktop\복지온.url"; Check (Test-Path $link) '바탕 화면 바로가기'; explorer.exe $link; Start-Sleep 12; Shot 'shortcut'; Say "바로가기 뒤 창: $(Titles)"
  Get-Process msedge, chrome, firefox -ErrorAction SilentlyContinue | Stop-Process -Force
  if (Test-Path $node) {
    $tool = New-Item -ItemType Directory -Force "$env:RUNNER_TEMP\tool"; $env:Path = "$env:ProgramFiles\nodejs;$env:Path"; npm install --prefix $tool --silent --no-save playwright-core@1
    $env:PLAYWRIGHT_AT = $tool; $env:BROWSER = 'msedge'
    $f = & $node tests/flow-check.mjs http://127.0.0.1:8080 C:\bokjion\data\setup-code.txt "$out\flow" 2>&1 | Out-String; $c = $LASTEXITCODE; Say $f; Check ($c -eq 0) '엣지에서 첫날 순서'
  }
}

function Setup([int]$limit = 600) { # 창 없이 설치하고 글과 코드를 돌려준다.
  $env:BOKJION_CHECK = '1'; $t = Get-Date; $text = (& .\install-windows.cmd -NoBrowser 2>&1 | Out-String); $code = $LASTEXITCODE
  Say "--- 설치 글 (코드 $code, $([int]((Get-Date) - $t).TotalSeconds)초)`n$text---"; [pscustomobject]@{ code = $code; text = $text }
}
if ($Part -eq 'abuse') {
  $hosts = "$env:SystemRoot\System32\drivers\etc\hosts"; $keep = Get-Content $hosts -Raw
  Add-Content $hosts "`r`n127.0.0.1 nodejs.org"; ipconfig /flushdns | Out-Null
  $r = Setup | Select-Object -Last 1; Check ($r.code -eq 1 -and $r.text -match '설치한 뒤 다시') 'Node.js를 못 받으면 멈추고 할 일을 알려 줌' $r.code
  Set-Content $hosts $keep -NoNewline; ipconfig /flushdns | Out-Null
  # 오래된 Node.js가 깔린 컴퓨터
  $cpu = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }; $sum = (Invoke-WebRequest https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt).Content
  if ($sum -match "node-v20[0-9.]*-$cpu\.msi") { Invoke-WebRequest "https://nodejs.org/dist/latest-v20.x/$($Matches[0])" -OutFile "$env:RUNNER_TEMP\n20.msi"; Start-Process msiexec.exe "/i `"$env:RUNNER_TEMP\n20.msi`" /qn /norestart" -Wait; Say "옛 Node.js: $(& $node --version)" }
  # 다른 프로그램이 8080번을 씀
  $py = Start-Process python -ArgumentList '-m', 'http.server', '8080', '--bind', '127.0.0.1' -PassThru; Start-Sleep 4
  $r = Setup | Select-Object -Last 1; Check ($r.code -eq 1 -and $r.text -match '8080번을 쓰고') '8080번을 다른 프로그램이 쓰면 알려 줌' $r.code; Check (-not (Test-Path C:\bokjion\selfhost)) '그때는 아무것도 복사하지 않음'; Stop-Process $py -Force
  Say "지금 Node.js: $(& $node --version)"
  # 다른 파일이 든 C:\bokjion
  New-Item -ItemType Directory C:\bokjion -Force | Out-Null; Set-Content C:\bokjion\my.txt 'mine'; $r = Setup | Select-Object -Last 1; Check ($r.code -eq 1 -and (Get-Content C:\bokjion\my.txt) -eq 'mine') '다른 파일이 있으면 건드리지 않음' $r.code; Remove-Item C:\bokjion -Recurse -Force
  # 복사하는 도중에 창을 닫음
  $env:BOKJION_CHECK = '1'; $p = Start-Process cmd.exe -ArgumentList '/c', "`"$pwd\install-windows.cmd`" -NoBrowser" -PassThru; $t = Get-Date
  while (-not (Test-Path C:\bokjion\lib) -and ((Get-Date) - $t).TotalSeconds -lt 240) { Start-Sleep -Milliseconds 50 }; taskkill /T /F /PID $p.Id | Out-Null
  Say "도중에 닫음: $((Get-ChildItem C:\bokjion -Name) -join ', ')"; Start-Sleep 2
  $r = Setup | Select-Object -Last 1; Check ($r.code -eq 0 -and (Up)) '도중에 닫은 뒤 다시 누르면 설치됨' $r.code
  $s = & $node tests/install-check.mjs setup C:\bokjion\data 2>&1 | Out-String; Check ($LASTEXITCODE -eq 0) '기관 만들기' $s
  # 두 번 연달아 누름
  $two = 1, 2 | ForEach-Object { Start-Process cmd.exe -ArgumentList '/c', "`"`"$pwd\install-windows.cmd`" -NoBrowser > `"$out\twice$_.txt`" 2>&1`"" -PassThru }; $two | Wait-Process -Timeout 240; Say "연달아 누른 결과 코드: $(($two | ForEach-Object ExitCode) -join ', ')"
  1, 2 | ForEach-Object { Say "--- twice$_`n$(Get-Content "$out\twice$_.txt" -Raw -Encoding utf8)" }; Check ((WaitUp 30) -ge 0) '연달아 눌러도 끝나면 켜져 있음'; $t2 = (Get-Content "$out\twice1.txt", "$out\twice2.txt" -Raw -Encoding utf8) -join ' '; Check ($t2 -match '다른 창에서 이미' -and $t2 -notmatch 'CategoryInfo') '둘째 창은 한국어로 알려 줌'
  # 업데이트하다 창을 닫음: 재부팅하면 켜질 수 있게 작업이 살아 있어야 한다.
  $p = Start-Process cmd.exe -ArgumentList '/c', "`"$pwd\install-windows.cmd`" -NoBrowser" -PassThru; $t = Get-Date
  $hit = $false; while (-not $hit -and ((Get-Date) - $t).TotalSeconds -lt 60) { $hit = @((Get-ScheduledTask bokjion -ErrorAction SilentlyContinue).Triggers).Count -eq 1 }; taskkill /T /F /PID $p.Id | Out-Null; $k = Get-ScheduledTask bokjion
  Check ($hit -and $k.State -ne 'Disabled' -and @($k.Triggers).Count -eq 1) '업데이트하다 닫아도 재부팅하면 켜지게 남음' $k.State; Say "그때 트리거 $(@($k.Triggers).Count)개, 상태 $($k.State)"
  $r = Setup | Select-Object -Last 1; Check ($r.code -eq 0 -and (Up) -and @((Get-ScheduledTask bokjion).Triggers).Count -eq 2) '다시 누르면 업데이트를 마침' $r.code
  # 서버가 갑자기 죽음
  $own = (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue).OwningProcess | Select-Object -First 1; if ($own) { Stop-Process -Id $own -Force }; Start-Sleep 1; Check (-not (Up)) '강제로 끔'
  $back = WaitUp 240; Check ($back -ge 0) "서버가 죽으면 저절로 다시 켜짐 (${back}초)" (Get-ScheduledTask bokjion -ErrorAction SilentlyContinue | Get-ScheduledTaskInfo -ErrorAction SilentlyContinue | Out-String)
  if ($back -lt 0) { Start-ScheduledTask bokjion; Check ((WaitUp 30) -ge 0) '손으로는 켜짐' }
  $s = & $node tests/install-check.mjs verify C:\bokjion\data 2>&1 | Out-String; Check ($LASTEXITCODE -eq 0) '갑자기 꺼진 뒤에도 자료 그대로' $s
  # 일반 직원 계정은 자료를 못 읽어야 한다.
  $pw = ConvertTo-SecureString 'Lab-Pass-2027!x' -AsPlainText -Force; New-LocalUser plain -Password $pw | Out-Null; Add-LocalGroupMember -SID S-1-5-32-545 -Member plain -ErrorAction SilentlyContinue
  $a = New-ScheduledTaskAction -Execute cmd.exe -Argument '/c type C:\bokjion\data\welfare.sqlite > C:\Users\Public\peek.txt 2>&1 & echo done >> C:\Users\Public\peek.txt'
  Set-Content "$env:RUNNER_TEMP\r.inf" ''; Register-ScheduledTask peek -Action $a -User plain -Password 'Lab-Pass-2027!x' -ErrorAction SilentlyContinue | Out-Null; Start-ScheduledTask peek -ErrorAction SilentlyContinue; Start-Sleep 8
  $peek = Get-Content C:\Users\Public\peek.txt -Raw -ErrorAction SilentlyContinue; if ($peek) { Check ($peek -match 'denied|거부' -and $peek -notmatch 'SQLite format') '일반 계정은 자료를 읽지 못함' $peek.Substring(0, [Math]::Min(200, $peek.Length)) } else { Say '건너뜀: 일반 계정 시험을 돌리지 못함' }
}

if ($Part -eq 'korean') {
  $job = Start-Job { Install-Language ko-KR *>&1 | Out-String }; if (Wait-Job $job -Timeout 600) { Say "한국어 설치: $(Receive-Job $job)" } else { Say '한국어 언어팩: 10분 안에 끝나지 않음' }
  Set-WinSystemLocale ko-KR
  $pw = 'Lab-Pass-2027!x'; $me = '김 복지'; New-LocalUser $me -Password (ConvertTo-SecureString $pw -AsPlainText -Force) | Out-Null; Add-LocalGroupMember -SID S-1-5-32-544 -Member $me
  function As($name, $line, $limit = 420) {
    Register-ScheduledTask $name -Action (New-ScheduledTaskAction -Execute cmd.exe -Argument "/c $line") -User $me -Password $pw -RunLevel Highest -Force | Out-Null; Start-ScheduledTask $name; Start-Sleep 3
    for ($i = 0; $i -lt $limit -and (Get-ScheduledTask $name).State -eq 'Running'; $i++) { Start-Sleep 1 }; (Get-ScheduledTaskInfo $name).LastTaskResult
  }
  As first 'echo hi'; $home2 = (Get-CimInstance Win32_UserProfile | Where-Object LocalPath -match '복지').LocalPath; Say "사용자 폴더: $home2"
  $d = (New-Item -ItemType Directory -Force "$home2\OneDrive\바탕 화면").FullName; curl.exe -s -o "$d\복지온 설치.cmd" https://bokjion-demo.vercel.app/install-windows.cmd
  Set-Content "$home2\run.cmd" -Encoding utf8NoBOM -Value "@echo off`r`nchcp 65001 >nul`r`nset BOKJION_CHECK=1`r`npowershell -NoProfile -Command `"Set-Culture ko-KR; Set-WinUILanguageOverride ko-KR`"`r`necho TEMP=%TEMP%`r`ncall `"$d\복지온 설치.cmd`"`r`nexit /b %errorlevel%`r`n"
  $code = As setup "`"`"$home2\run.cmd`" > C:\Users\Public\ko.txt 2>&1`""; $text = Get-Content C:\Users\Public\ko.txt -Raw -Encoding utf8; Say "--- 한글 사용자 첫 설치 (코드 $code)`n$text"
  Check ($code -eq 0 -and (Up)) '한글 이름 사용자와 한글 폴더에서 설치됨' $code; Check ($text -match '설치했습니다') '한글 안내가 깨지지 않음'
  $code = As again "`"`"$home2\run.cmd`" > C:\Users\Public\ko2.txt 2>&1`""; $text = Get-Content C:\Users\Public\ko2.txt -Raw -Encoding utf8; Say "--- 한국어 설정이 적용된 뒤 다시 (코드 $code)`n$text"; Check ($code -eq 0 -and (Up)) '한국어 설정에서 업데이트됨' $code
  if (Test-Path $node) { $s = & $node tests/install-check.mjs setup C:\bokjion\data 2>&1 | Out-String; Check ($LASTEXITCODE -eq 0) '기관 만들기' $s }
}
Say "끝: 문제 $script:bad 건"; exit [int]($script:bad -gt 0)
