// 설치된 서버를 밖에서 확인한다. CI가 `setup`(기관 만들기)과 `verify`(업데이트·재시작 뒤)로 부른다.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [step, data] = process.argv.slice(2), url = 'http://127.0.0.1:8080', password = 'install check secret phrase';
const must = (ok, what) => { if (!ok) { console.error('실패: ' + what); process.exit(1); } console.log('확인: ' + what); };
const post = (route, body) => fetch(url + route, { method: 'POST', redirect: 'manual', headers: { origin: url }, body: new URLSearchParams(body) });
const code = join(data, 'setup-code.txt');

if (step === 'setup') {
  const made = await post('/auth/setup', { code: readFileSync(code, 'utf8').trim(), org: '설치 확인', email: 'a@example.org', name: '관리자', password, password2: password });
  must(made.status === 303, '설정 코드로 기관 만들기');
}
must(!existsSync(code), '설정 코드 파일이 사라짐');
const cookie = (await post('/auth/login', { email: 'a@example.org', password })).headers.get('set-cookie')?.split(';')[0];
must(cookie, '로그인');
const office = await (await fetch(url + '/api/office', { headers: { cookie } })).json();
must(office.organizations?.length === 1, '기관 자료 유지');
if (step === 'verify') must(readdirSync(join(data, 'backups')).some(x => x.startsWith('auto-')), '자동 백업');
