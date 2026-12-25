# 사무실 컴퓨터 한 대에 설치하기

직원이 적은 기관이 컴퓨터 한 대로 복지온을 쓰는 순서입니다. 1~3번까지 하면 그 컴퓨터에서 바로 써 볼 수 있습니다. 다른 직원도 쓰려면 5번까지 마칩니다.

서버 역할을 할 컴퓨터는 업무시간 동안 켜 둘 수 있어야 합니다. 절전 모드를 끄고, 공용 컴퓨터는 피하세요.

## 1. Node.js 설치

[nodejs.org](https://nodejs.org/ko/download)에서 24 버전 이상을 설치합니다. 설치가 끝나면 터미널(Windows는 PowerShell)에서 확인합니다.

```sh
node --version
```

`v24`보다 큰 숫자가 나오면 됩니다.

## 2. 복지온 받기

[저장소](https://github.com/dawith-ai/bokjion-office)에서 **Code → Download ZIP**을 누르고 압축을 풉니다. 이 안내에서는 Windows는 `C:\bokjion`, 리눅스는 `/opt/bokjion`에 풀었다고 가정합니다.

## 3. 켜고 기관 만들기

압축을 푼 폴더에서 실행합니다.

```sh
npm start
```

터미널에 나온 설정 코드를 복사하고 `http://127.0.0.1:8080/auth/setup`을 엽니다. 코드, 기관 이름, 관리자 정보를 넣으면 업무 홈이 열립니다. 홈의 **시작하기** 안내를 따라 시설 유형을 고르고 직원을 초대하세요.

## 4. 컴퓨터를 켜면 자동으로 시작하기

터미널을 닫으면 복지온도 꺼집니다. 아래처럼 등록해 두면 컴퓨터를 다시 켜도 알아서 시작합니다.

**Windows** — PowerShell을 관리자 권한으로 열고 실행합니다.

```powershell
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument "selfhost/server.mjs" -WorkingDirectory "C:\bokjion"
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0 -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName "bokjion" -Action $action -Trigger $trigger -Settings $settings -User "NT AUTHORITY\LOCAL SERVICE"
icacls C:\bokjion /grant "NT AUTHORITY\LOCAL SERVICE:(OI)(CI)M"
Start-ScheduledTask -TaskName "bokjion"
```

**리눅스** — `/etc/systemd/system/bokjion.service` 파일을 만듭니다. 먼저 전용 사용자를 만들고 폴더에 쓰기 권한을 줍니다.

```sh
sudo useradd --system --shell /usr/sbin/nologin bokjion
sudo chown -R bokjion: /opt/bokjion
```

```ini
[Unit]
Description=Bokjion Office
After=network.target

[Service]
User=bokjion
WorkingDirectory=/opt/bokjion
ExecStart=/usr/bin/env node selfhost/server.mjs
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now bokjion
```

## 5. 다른 직원도 접속하게 하기

복지온은 기본으로 설치한 컴퓨터에서만 열립니다. 결재 문서와 비밀번호가 오가므로 다른 기기에서는 **HTTPS 주소**로만 쓰게 되어 있습니다. 필요한 것은 두 가지입니다.

- **도메인 하나.** 예: `office.example.org`. 도메인의 A 레코드가 사무실 인터넷 주소를 가리키게 하고, 공유기에서 80번과 443번 포트를 이 컴퓨터로 연결합니다. 인터넷 주소가 자주 바뀌는 회선이면 통신사나 전산 업체에 고정 주소를 문의하세요.
- **[Caddy](https://caddyserver.com/docs/install).** HTTPS 인증서를 자동으로 받고 갱신해 주는 프로그램입니다. `Caddyfile`에 세 줄을 적고 실행합니다.

```
office.example.org {
	reverse_proxy 127.0.0.1:8080
}
```

복지온에도 같은 주소를 알려 줍니다. 등록한 뒤 다시 시작해야 적용됩니다.

- Windows: PowerShell(관리자)에서 `[Environment]::SetEnvironmentVariable("WELFARE_PUBLIC_ORIGIN","https://office.example.org","Machine")`을 실행하고 컴퓨터를 다시 시작합니다.
- 리눅스: `[Service]` 아래에 `Environment=WELFARE_PUBLIC_ORIGIN=https://office.example.org`를 넣고 `sudo systemctl daemon-reload && sudo systemctl restart bokjion`을 실행합니다.

주소를 등록하면 설치한 컴퓨터에서도 `http://127.0.0.1:8080` 대신 이 주소로만 열립니다.

휴대전화의 Wi-Fi를 끄고 `https://office.example.org`를 열어 로그인 화면이 나오면 끝입니다. 이제 **직원** 메뉴에서 가입 링크를 복사해 보내세요.

## 6. 매주 금요일에 할 일

복지온 폴더에서 백업을 만들고 확인합니다. 사용 중에 해도 됩니다. 파일 이름의 날짜만 바꾸세요.

```sh
node selfhost/cli.mjs backup backups/welfare-2026-12-25.sqlite
node selfhost/cli.mjs verify-backup backups/welfare-2026-12-25.sqlite
```

만든 파일을 외장 디스크처럼 **다른 곳에** 옮겨 둡니다. 직원 정보와 결재 문서가 모두 들어 있으니 아무나 열 수 없는 곳에 보관하세요. 되살리는 방법은 [자체 호스팅 안내](selfhost.md#전체-백업-및-신규-경로-복구)에 있습니다.

## 막힐 때

| 증상 | 확인할 것 |
| --- | --- |
| 설정 코드가 틀렸다고 나옴 | 코드는 서버를 켤 때마다 바뀝니다. 터미널에서 마지막에 나온 코드를 쓰세요. 자동 시작을 등록하기 전에 3번을 먼저 마치는 편이 쉽습니다. |
| 컴퓨터에서는 되는데 밖에서 안 열림 | 도메인의 A 레코드, 공유기 포트 연결, Caddy 실행 여부를 차례로 봅니다. |
| 직원이 비밀번호를 잊음 | **직원** 메뉴에서 비밀번호 재설정 링크를 만들어 보냅니다. |
| 관리자가 비밀번호를 잊음 | 다른 관리자가 링크를 보냅니다. 관리자가 한 명뿐이면 서버에서 `node selfhost/cli.mjs reset-password 이메일`을 실행합니다. |
