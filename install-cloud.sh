#!/bin/sh
# 새로 빌린 우분투 서버에 복지온과 HTTPS 주소를 한 번에 설치하고 업데이트한다. 안내: docs/install-cloud.md
#   curl -fsSL https://raw.githubusercontent.com/dawith-ai/bokjion-office/main/install-cloud.sh | sudo sh
#   curl -fsSL … | sudo sh -s -- https://office.example.org      기관 주소(도메인)가 있을 때
# 다시 실행하면 새 버전으로 바꾸고 기관 자료와 주소는 그대로 둔다.
set -eu
stop() { echo; echo "멈췄습니다. $1" >&2; exit 1; }
say() { { echo; echo "[$1/4] $2"; } 2>/dev/null || :; }

# 내려받다 끊긴 파일이 반만 실행되지 않게 모두 읽은 뒤 맨 아래에서 시작한다.
main() {
  mark='# 복지온 설치 파일이 만든 설정입니다.'
  site=/etc/caddy/Caddyfile
  unit=/etc/systemd/system/bokjion.service
  tools=/usr/local/lib/bokjion
  # 설치 중에 창이 닫혀도 끝까지 마친다.
  trap '' HUP PIPE
  [ "$(id -u)" = 0 ] || stop '관리자 권한이 필요합니다. 안내에 있는 명령을 sudo까지 그대로 붙여넣어 주세요.'
  command -v apt-get >/dev/null && command -v systemctl >/dev/null || stop '우분투 24.04 서버에서 실행해 주세요.'
  case $(uname -m) in x86_64) cpu=x64;; aarch64) cpu=arm64;; *) stop '지원하지 않는 서버 종류입니다. x86 또는 ARM 64비트 서버를 골라 주세요.';; esac

  # 이미 다른 웹사이트가 있는 서버의 설정은 건드리지 않는다.
  given=$(dpkg-query -W -f='${Conffiles}\n' caddy 2>/dev/null | awk -v f="$site" '$1==f{print $2}') || given=
  if [ -f "$site" ] && ! grep -qF "$mark" "$site" && [ "$(md5sum < "$site" | cut -d' ' -f1)" != "$given" ]; then stop '이 서버에 다른 웹사이트 설정이 있습니다. 복지온만 쓸 새 서버에 설치해 주세요.'; fi
  if ss -Hltnp '( sport = :80 or sport = :443 )' | grep -qv '"caddy"'; then stop '다른 웹 서버가 80번이나 443번을 쓰고 있습니다. 복지온만 쓸 새 서버에 설치해 주세요.'; fi

  say 1 '필요한 프로그램을 받습니다. 몇 분 걸릴 수 있습니다.'
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
  # 새 서버는 켜자마자 스스로 업데이트하느라 잠겨 있을 때가 있다. 전에 하다 끊긴 설치는 먼저 마무리한다.
  apt="apt-get -qq -o DPkg::Lock::Timeout=300"
  try=0
  until dpkg --configure -a </dev/null >/dev/null 2>&1 && $apt update </dev/null >/dev/null 2>&1; do
    try=$((try + 1)); [ $try -lt 30 ] || stop '서버가 프로그램 목록을 받지 못합니다. 10분 뒤 같은 명령을 다시 실행해 주세요.'
    sleep 10
  done
  $apt install -y ca-certificates curl gnupg xz-utils </dev/null >/dev/null
  work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
  get() { curl -fsSL --retry 3 --connect-timeout 20 "$@"; }

  address=${1:-}
  address=$(printf %s "${address%/}" | tr 'A-Z' 'a-z')
  old=; [ ! -f "$unit" ] || old=$(sed -n 's/^Environment=WELFARE_PUBLIC_ORIGIN=//p' "$unit")
  if [ -z "$address" ]; then
    case $old in
      ''|https://*.sslip.io)
        # 도메인이 없으면 서버 인터넷 주소가 들어간 임시 주소를 쓴다. 고정 IP를 나중에 붙여 주소가 바뀌었으면 따라간다.
        ip=$(get -4 https://checkip.amazonaws.com) || ip=
        printf '%s' "$ip" | grep -Eqx '([0-9]{1,3}\.){3}[0-9]{1,3}' || stop '이 서버의 인터넷 주소를 알아내지 못했습니다. 잠시 뒤 다시 실행해 주세요.'
        address=https://$(printf %s "$ip" | tr . -).sslip.io;;
      *) address=$old;;
    esac
  fi
  printf '%s' "$address" | grep -Eqx 'https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?' || stop '주소는 https://office.example.org 처럼 넣어 주세요.'

  get https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o "$work/sums"
  line=$(grep -E "node-v24[0-9.]*-linux-$cpu\.tar\.xz\$" "$work/sums") || stop 'Node.js를 찾지 못했습니다. 잠시 뒤 다시 실행해 주세요.'
  file=${line##* }; version=${file#node-}; version=${version%-linux-*}
  if [ "$("$tools/node" --version 2>/dev/null || true)" != "$version" ]; then
    get "https://nodejs.org/dist/$version/$file" -o "$work/$file"
    (cd "$work" && printf '%s\n' "$line" | sha256sum -c --quiet) || stop '받은 Node.js 파일이 온전하지 않습니다. 다시 실행해 주세요.'
    tar -xJf "$work/$file" -C "$work"
    mkdir -p "$tools"; install -m 755 "$work/${file%.tar.xz}/bin/node" "$tools/node.new"; mv -f "$tools/node.new" "$tools/node"
  fi
  command -v node >/dev/null || ln -s "$tools/node" /usr/local/bin/node
  PATH=$tools:$PATH

  get https://dl.cloudsmith.io/public/caddy/stable/gpg.key -o "$work/key"
  get https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o "$work/list"
  gpg --dearmor -o "$work/key.gpg" "$work/key"
  install -m 644 "$work/key.gpg" /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  install -m 644 "$work/list" /etc/apt/sources.list.d/caddy-stable.list
  $apt update </dev/null
  $apt install -y -o Dpkg::Options::=--force-confold caddy </dev/null >/dev/null

  say 2 '복지온을 설치합니다.'
  here=$(cd "$(dirname "$0")" && pwd)
  if [ "$(basename "$0")" = install-cloud.sh ] && [ -f "$here/install-linux.sh" ]; then from=$here
  else
    # 정식 배포판이 있으면 그것을, 아직 없으면 개발 중인 최신본을 받는다.
    repo=https://github.com/dawith-ai/bokjion-office
    tag=$(get -o /dev/null -w '%{url_effective}' "$repo/releases/latest"); ref=refs/heads/main
    case $tag in */releases/tag/*) ref=refs/tags/${tag##*/};; esac
    get "$repo/archive/$ref.tar.gz" -o "$work/app.tar.gz"
    mkdir "$work/app"; tar -xzf "$work/app.tar.gz" -C "$work/app" --strip-components=1; from=$work/app
  fi
  sh "$from/install-linux.sh" "$address" </dev/null >"$work/log" || { cat "$work/log"; stop '복지온을 설치하지 못했습니다. 위에 나온 말을 확인해 주세요.'; }

  say 3 'HTTPS 주소를 연결합니다.'
  printf '%s\n%s {\n\treverse_proxy 127.0.0.1:8080\n}\n' "$mark" "${address#https://}" > "$site"
  if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi
  systemctl enable --quiet caddy
  systemctl restart caddy

  say 4 '주소가 열리는지 확인합니다. 처음에는 1분쯤 걸립니다.'
  open=; i=0
  while [ $i -lt 18 ]; do
    if curl -fsS -o /dev/null --max-time 5 "$address/auth/login" 2>/dev/null; then open=1; break; fi
    i=$((i + 1)); sleep 5
  done
  code=/opt/bokjion/data/setup-code.txt
  echo; echo '----------------------------------------'
  if [ -n "$open" ]; then echo '설치가 끝났습니다.'; else echo '설치는 됐지만 주소가 아직 열리지 않습니다.'; fi
  echo; echo "주소:      $address"
  [ ! -f "$code" ] || echo "설정 코드: $(cat "$code")"
  if [ -n "$old" ] && [ "$old" != "$address" ]; then echo; echo "주소가 $old 에서 바뀌었습니다. 직원에게 새 주소를 알려 주세요."; fi
  if [ -z "$open" ]; then
    echo; echo '차례로 확인해 주세요.'
    echo ' 1. 서버 업체 화면의 방화벽에서 HTTP(80)와 HTTPS(443)를 열었나요?'
    echo ' 2. 내 도메인을 넣었다면, 도메인이 이 서버의 고정 IP를 가리키나요?'
    echo '고친 뒤 몇 분 기다렸다가 주소를 열어 보세요. 그래도 안 되면 같은 명령을 다시 실행합니다.'
  fi
  echo '----------------------------------------'
}
main "$@"
