#!/bin/sh
# 복지온 리눅스 설치와 업데이트 (systemd를 쓰는 배포판).
#   sudo sh install-linux.sh                             이 컴퓨터에서만
#   sudo sh install-linux.sh https://office.example.org  다른 직원도 접속할 주소가 있을 때
# 다시 실행하면 프로그램만 새 버전으로 바꾸고 data 폴더(기관 자료)는 건드리지 않습니다.
set -eu
target=/opt/bokjion
unit=/etc/systemd/system/bokjion.service
parts='lib public selfhost drizzle'
source=$(cd "$(dirname "$0")" && pwd)
address=${1:-}
stop() { echo "$1" >&2; exit 1; }

[ "$(id -u)" = 0 ] || stop '관리자 권한이 필요합니다. sudo sh install-linux.sh 로 실행해 주세요.'
command -v systemctl >/dev/null || stop 'systemd가 없는 배포판입니다. docs/selfhost.md의 Docker 설치를 이용해 주세요.'
address=$(printf %s "${address%/}" | tr 'A-Z' 'a-z')
[ -z "$address" ] || printf '%s' "$address" | grep -Eqx 'https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]+)?' && case $address in *:443) false;; esac || stop '주소는 https://office.example.org 처럼 넣어 주세요.'
for part in $parts; do [ -d "$source/$part" ] || stop "$part 폴더가 없습니다. ZIP 파일의 압축을 모두 푼 뒤 다시 실행해 주세요."; done
node=$(command -v node || true)
[ -n "$node" ] || stop 'Node.js 24 이상이 필요합니다. https://nodejs.org/ko/download 에서 설치한 뒤 다시 실행해 주세요.'
node=$(readlink -f "$node")
case $node in /home/*|/root/*) stop "Node.js가 개인 폴더($node)에 있어 자동 시작에 쓸 수 없습니다. 모든 사용자용으로 설치해 주세요.";; esac
[ "$("$node" -p 'process.versions.node.split(".")[0]')" -ge 24 ] || stop "Node.js 24 이상이 필요합니다. 지금은 $("$node" --version)입니다."

updating=; [ ! -f "$target/selfhost/server.mjs" ] || updating=1
if [ -z "$updating" ] && [ -d "$target" ] && [ -n "$(ls -A "$target")" ]; then stop "$target 폴더에 다른 파일이 있습니다. 먼저 옮겨 주세요."; fi
# 주소를 다시 적지 않으면 전에 등록한 주소를 그대로 쓴다.
if [ -z "$address" ] && [ -f "$unit" ]; then address=$(sed -n 's/^Environment=WELFARE_PUBLIC_ORIGIN=//p' "$unit"); fi

id bokjion >/dev/null 2>&1 || useradd --system --shell /usr/sbin/nologin bokjion
systemctl stop bokjion 2>/dev/null || true
if "$node" -e 'require("net").connect(8080,"127.0.0.1").on("connect",()=>process.exit(0)).on("error",()=>process.exit(1))'; then
  stop '다른 프로그램이 8080번을 쓰고 있습니다. 전에 켜 둔 복지온이 있으면 끄고 다시 실행해 주세요.'
fi
mkdir -p "$target/data"
chown root:root "$target"; chmod 755 "$target"
if [ "$source" != "$target" ]; then
  # 모두 복사한 뒤에 바꿔 끼운다. 복사하다 실패해도 쓰던 프로그램이 남는다.
  for part in $parts; do rm -rf "$target/$part.new"; cp -R "$source/$part" "$target/$part.new"; done
  for part in $parts; do rm -rf "${target:?}/$part"; mv "$target/$part.new" "$target/$part"; done
  cp "$source/package.json" "$source/LICENSE" "$target/"
fi
# npm start로 쓰던 폴더에서 처음 설치하면 그 자료를 복사해 이어 쓴다. 원래 자료는 그대로 둔다.
moved=
if [ "$source" != "$target" ] && [ -f "$source/data/welfare.sqlite" ] && [ ! -f "$target/data/welfare.sqlite" ]; then
  cp -R "$source/data/." "$target/data/"; moved=1
fi
for part in $parts package.json LICENSE; do chown -R root:root "$target/$part"; chmod -R u=rwX,go=rX "$target/$part"; done
chown -R bokjion: "$target/data"; chmod 700 "$target/data"

cat > "$unit" <<UNIT
[Unit]
Description=Bokjion Office
After=network.target

[Service]
User=bokjion
WorkingDirectory=$target
ExecStart=$node selfhost/server.mjs
${address:+Environment=WELFARE_PUBLIC_ORIGIN=$address}
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$target/data

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --quiet bokjion
systemctl start bokjion

ready=; i=0
while [ $i -lt 60 ]; do
  if "$node" -e 'fetch("http://127.0.0.1:8080/auth/login").then(()=>process.exit(0),()=>process.exit(1))'; then ready=1; break; fi
  i=$((i + 1)); sleep 0.5
done
if [ -z "$ready" ]; then journalctl -u bokjion -n 15 --no-pager >&2 || true; stop '복지온이 켜지지 않았습니다. 위 기록을 확인해 주세요.'; fi

open=${address:-http://127.0.0.1:8080}
echo
if [ -f "$target/data/setup-code.txt" ]; then
  echo "설치했습니다. $open/auth/setup 을 열고 설정 코드를 넣으세요:  $(cat "$target/data/setup-code.txt")"
elif [ -n "$moved" ]; then echo '쓰던 기관 자료로 이어서 쓸 수 있습니다. 전처럼 로그인하세요.'
elif [ -n "$updating" ]; then echo '새 버전으로 바꿨습니다. 기관 자료는 그대로입니다.'
else echo '설치했습니다.'; fi
echo "주소: $open"
echo "자료: $target/data   자동 백업: $target/data/backups"
