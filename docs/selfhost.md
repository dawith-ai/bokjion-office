# 자체 호스팅

Node.js 24 이상이 필요합니다. 아래 명령은 저장소 루트에서 실행합니다. 패키지 설치와 빌드 없이 업무공간과 체험판을 실행할 수 있습니다.

```sh
npm start
```

계정이 하나도 없으면 터미널에 **첫 관리자 설정 코드**가 나옵니다. `http://127.0.0.1:8080/auth/setup`을 열어 코드를 입력하고 첫 관리자 계정을 만드세요. 코드는 서버를 다시 켤 때마다 바뀌고, 계정이 하나라도 생기면 쓸 수 없습니다. 비밀번호는 12자 이상입니다. 서버는 기본적으로 `127.0.0.1`에서만 접속을 받습니다.

## 직원 계정

1. 기관 관리자가 **직원** 메뉴에서 이메일을 등록합니다. 여러 명이면 엑셀 명단을 올립니다.
2. **가입 링크 복사**를 눌러 직원에게 보냅니다. 링크는 7일 동안 한 번만 쓸 수 있고, 초대를 취소하면 함께 무효가 됩니다.
3. 직원이 이름과 비밀번호를 정하고 **참여**를 누릅니다.

한 이메일을 두 기관이 함께 초대했다면 링크를 만들 수 없습니다. 이때는 서버 관리자가 `node selfhost/cli.mjs create-user 이메일 '이름'`으로 계정을 만듭니다. 비밀번호를 잊은 직원은 `node selfhost/cli.mjs reset-password 이메일`로 초기화하며, 기존 로그인은 모두 끊깁니다. 직원 본인은 화면 위의 **비밀번호 변경**을 씁니다.

퇴직한 직원은 **직원** 메뉴에서 퇴직 처리합니다. 결재할 문서가 남아 있으면 먼저 정리해야 합니다.

## 환경 변수

| 환경 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `WELFARE_DB` | `data/welfare.sqlite` | SQLite 파일 경로. 계정 관리 CLI와 서버에 같은 경로를 사용합니다. |
| `WELFARE_PORT` | `8080` | 서버의 루프백 포트. |
| `WELFARE_PUBLIC_ORIGIN` | 미설정 | HTTPS 리버스 프록시의 공개 주소. 예를 들어 `https://office.example.org`를 설정합니다. |

외부 접속이 필요한 경우 동일 호스트의 HTTPS 프록시를 통해 루프백 포트로 연결하고, 설정한 공개 주소의 `Host` 헤더를 전달합니다. 이 설정에서는 보안 쿠키가 사용됩니다. 서비스는 단일 서버를 기준으로 하며 로그인 시도 제한은 프로세스 메모리에 저장됩니다.

## 전체 백업 및 신규 경로 복구

자체 호스팅 서버의 운영자는 기관 데이터와 전자결재 원본 첨부, 개인 임시저장 문서, 등록대장, 로컬 계정과 비밀번호 해시, 로그인 세션 정보를 포함하는 전체 SQLite 백업을 생성할 수 있습니다. 기관별 JSON 내보내기와는 별개이며, ChatGPT Sites의 D1 서버에는 이 로컬 도구를 적용할 수 없습니다.

```sh
# 운영 서버와 같은 DB를 선택한 상태에서, 새로운 백업 파일에 저장
WELFARE_DB=data/welfare.sqlite node selfhost/cli.mjs backup backups/welfare-2026-12-22.sqlite

# 실제 무결성·외래 키·마이그레이션 체크섬·스키마 확인
node selfhost/cli.mjs verify-backup backups/welfare-2026-12-22.sqlite

# 기존 운영 DB를 덮어쓰지 않고 새 위치에만 복구
node selfhost/cli.mjs restore backups/welfare-2026-12-22.sqlite recovery/welfare.sqlite

# 복구본을 다른 포트로 열어 로그인 및 업무 자료를 검증
WELFARE_DB=recovery/welfare.sqlite WELFARE_PORT=8081 node selfhost/server.mjs
```

- 백업은 SQLite의 온라인 백업 API를 사용하므로 실행 중인 서버의 커밋된 WAL 기록까지 일관된 스냅샷으로 포함합니다. 업무 중단 없이 실행할 수 있지만 저부하 시간대에 수행하고, 필요한 파일 용량을 미리 확보하세요.
- 무결성 검사에 성공한 독립 SQLite 파일만 새 경로로 저장합니다. 같은 파일명이나 해당 경로의 SQLite 보조 파일이 있으면 중단하며, 덮어쓰기를 허용하지 않습니다.
- 복구 시 현재 소스가 인식하는 이전 마이그레이션까지 검증하고 신규 경로의 복사본에만 적용합니다. 알 수 없는 버전·스키마 또는 손상된 파일은 거부합니다. 원래 백업 파일과 운영 DB는 변경되지 않습니다.
- 복구본에는 비밀번호 해시와 계정이 유지되지만 이전 로그인 세션은 폐기하므로 직원은 다시 로그인합니다. 운영 DB로 전환하려면 복구본에서 관리자 및 직원 로그인, 결재 이력, 첨부 원본 다운로드, ERP/근태 집계를 직접 점검한 뒤 기존 서버를 종료하고 `WELFARE_DB`를 변경하여 기동하세요. 이전 운영 DB는 별도 보관하세요.
- 백업에 원본 개인정보와 비밀번호 해시가 포함됩니다. 서비스 관리자만 접근할 수 있는 비공개 경로에 보관하고 기관 정책에 따른 암호화·외부 백업·접근 통제·보존 기간 및 삭제 절차를 운영하세요. 이 도구는 파일 암호화, 외부 전송, 자동 보관 일정, 데이터의 업무 내용 진위 확인까지 제공하지 않습니다.
- Windows에서는 파일 경로에 공백이 있으면 따옴표로 묶고, PowerShell에서는 실행 전에 `$env:WELFARE_DB = "data/welfare.sqlite"`처럼 환경 변수를 설정합니다. 저장 위치는 하드링크를 지원하는 파일시스템(NTFS 등)에 두세요.

```sh
node --test tests/selfhost.test.mjs tests/recovery.test.mjs
```

## Docker Compose 설치

Docker 및 Compose가 설치된 서버에서 저장소 루트의 아래 명령을 실행합니다. 컨테이너는 비루트 사용자로 실행하고 이름 있는 볼륨에 DB를 보관합니다. 호스트 포트는 기본적으로 루프백에만 공개됩니다.

```sh
docker compose build
docker compose up -d
docker compose logs office   # 첫 관리자 설정 코드 확인
```

브라우저에서 http://127.0.0.1:8080/ 로 접속합니다. 외부 기관 이용자는 HTTPS 리버스 프록시와 동일한 `WELFARE_PUBLIC_ORIGIN`을 설정해야 합니다. Docker에서는 내부에서만 `WELFARE_BIND=0.0.0.0`으로 접속을 받고, 호스트에서 공개 포트를 임의로 확장하지 않습니다. 볼륨 삭제 명령 실행 시 데이터가 사라질 수 있으니 백업을 먼저 확인하세요. 컨테이너 이미지 빌드는 Docker 환경에서 별도로 확인해야 합니다.

```sh
docker compose exec office node selfhost/cli.mjs backup /app/data/backup-2026-12-22.sqlite
docker compose cp office:/app/data/backup-2026-12-22.sqlite ./backup-2026-12-22.sqlite
```
