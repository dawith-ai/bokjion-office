// 설치를 마친 빈 서버에서 첫날 안내를 브라우저로 그대로 따라 한다. CI가 Windows의 엣지와 빌린 서버 설치에서 부른다.
//   node tests/flow-check.mjs http://127.0.0.1:8080 <설정 코드 파일> <그림 폴더>
// 프로그램에는 필요 없는 도구라 playwright-core는 검사하는 곳에서만 설치한다.
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const [url, codeFile, shots] = process.argv.slice(2), password = 'install check secret phrase'; // install-check.mjs가 이 계정으로 이어서 확인한다
const { chromium } = createRequire(join(resolve(process.env.PLAYWRIGHT_AT || '.'), 'x.js'))('playwright-core');
mkdirSync(shots, { recursive: true });
const must = (ok, what, seen = '') => { if (!ok) throw new Error('실패: ' + what + ' ' + JSON.stringify(seen)); console.log('확인: ' + what); };
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome' });
console.log(browser.version(), process.platform);
const people = [];
async function person(name) {
  const page = await (await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1366, height: 625 }, ignoreHTTPSErrors: true, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
  page.setDefaultTimeout(20000); page.on('dialog', d => void d.accept());
  page.on('pageerror', e => { page.broken = e.message; });
  page.settle = () => page.waitForFunction(() => typeof data !== 'undefined' && data?.organization && document.querySelector('.layout') && !busy).then(() => page.waitForTimeout(300));
  page.menu = async tab => { await page.locator('#office-nav [data-tab="' + tab + '"]').click(); await page.settle(); };
  page.shot = (at, fullPage = false) => page.screenshot({ path: join(shots, name + '-' + at + '.png'), fullPage });
  people.push([name, page]); return page;
}
const register = async (page, name) => { await page.fill('[name=name]', name); await page.fill('[name=password]', password); await page.fill('[name=password2]', password); await page.click('form button.primary'); await page.settle(); };

try {
  const boss = await person('admin');
  await boss.goto(url + '/'); must(boss.url().endsWith('/auth/setup'), '빈 서버는 기관 만들기로 열림', boss.url());
  // 설치 파일처럼 주소에 코드를 붙여 연다.
  await boss.goto('about:blank'); await boss.goto(url + '/auth/setup#code=' + readFileSync(codeFile, 'utf8').trim()); must(await boss.isHidden('[name=code]'), '설정 코드가 저절로 들어감');
  await boss.fill('[name=org]', '햇살지역아동센터'); await boss.fill('[name=email]', 'a@example.org');
  await register(boss, '김관리'); must(/햇살지역아동센터/.test(await boss.innerText('header')), '기관 이름이 화면 위에 나옴'); await boss.shot('home', true);

  await boss.menu('settings'); await boss.click('[data-org-tab="display"]');
  const logo = boss.locator('form[data-action=org_logo_save]'); await logo.locator('input[type=file]').setInputFiles('public/brand/icon-192.png');
  await logo.locator('[data-org-image-preview] img').waitFor(); await logo.locator('button.primary').click(); await boss.settle();
  must((await boss.getAttribute('.brand img', 'src')).startsWith('data:image/'), '로고(CI)가 바뀜'); await boss.shot('logo');

  await boss.menu('members'); const invite = boss.locator('form[data-action=invite]');
  await boss.evaluate(() => { for (let d = document.querySelector('form[data-action=invite]').closest('details'); d; d = d.parentElement.closest('details')) d.open = true; });
  await invite.locator('[name=email]').fill('staff@example.org'); await invite.locator('button.primary').click(); await boss.settle();
  await boss.locator('[data-invite-link="staff@example.org"]').click();
  // 클립보드에 바로 복사되면 주소 칸이 나오지 않는다.
  await boss.waitForFunction(() => document.querySelector('[data-invite-url]') || /링크/.test(document.querySelector('#notice').textContent));
  const shown = boss.locator('[data-invite-url]'), link = String(await shown.count() ? await shown.inputValue() : await boss.evaluate(() => navigator.clipboard.readText()));
  must(link.startsWith(url), '직원 가입 링크', link.replace(/[^/]+$/, '…')); await boss.shot('members');

  const staff = await person('staff'); await staff.goto(link); await register(staff, '박직원'); must(true, '직원이 링크로 가입함');
  await staff.locator('#office-nav [data-tab=write]').click(); await staff.settle(); await staff.fill('#title', '물품 구입 건의'); await staff.click('.doc-edit-area'); await staff.keyboard.type('사무용품을 삽니다.');
  await staff.locator('[data-approver="0"]').selectOption({ label: (await staff.locator('[data-approver="0"] option').allInnerTexts()).find(x => x.includes('김관리')) });
  // 한국어 Windows의 엑셀이 저장한 CSV(CP949): "품목,금액 / 종이,1000"
  const csv = Buffer.from([0xc7, 0xb0, 0xb8, 0xf1, 0x2c, 0xb1, 0xdd, 0xbe, 0xd7, 13, 10, 0xc1, 0xbe, 0xc0, 0xcc, 0x2c, 0x31, 0x30, 0x30, 0x30]);
  await staff.setInputFiles('[data-attachment-input]', { name: '구입 목록.csv', mimeType: 'text/csv', buffer: csv });
  await staff.locator('[data-attachment-list]', { hasText: '구입 목록.csv' }).waitFor(); must(true, '엑셀 CSV를 붙임'); await staff.shot('write');
  await staff.click('form[data-action=compose_document] button[type=submit]'); await staff.waitForFunction(() => tab === 'docs' && selected && !busy);
  must(/김관리.*결재할 차례/.test(await staff.textContent('#notice')), '누가 결재할 차례인지 알림', await staff.textContent('#notice'));

  await boss.reload(); await boss.settle(); await boss.menu('home'); await boss.locator('.todo [data-doc]', { hasText: /./ }).first().click(); await boss.waitForSelector('.doc-decide'); await boss.shot('decide');
  const [file] = await Promise.all([boss.waitForEvent('download'), boss.locator('.attachment-list a[download]').first().click()]);
  must(file.suggestedFilename() === '구입 목록.csv', '한글 이름 그대로 내려받음', file.suggestedFilename());
  must(readFileSync(await file.path()).equals(csv), '붙인 파일이 한 글자도 바뀌지 않음');
  await boss.click('[data-decision=approve]'); await boss.waitForFunction(() => !document.querySelector('.doc-decide') && !busy); await boss.shot('approved', true);

  await staff.reload(); await staff.settle(); must(/결재 완료/.test(await staff.innerText('main')), '직원에게 결재 완료로 보임');
  await staff.waitForSelector('.doc-print-sheet');
  await staff.pdf({ format: 'A4', path: join(shots, 'print.pdf') }); await staff.emulateMedia({ media: 'print' });
  const sheet = staff.locator('.doc-print-sheet').first(), printed = await sheet.innerText();
  must(/물품 구입 건의/.test(printed) && /사무용품을 삽니다/.test(printed) && /김관리/.test(printed) && await sheet.locator('img[src^="data:image"]').first().isVisible() && !await staff.locator('header').first().isVisible(), '인쇄하면 제목, 본문, 결재란, 로고만 나옴', printed.slice(0, 300));
  await staff.emulateMedia({ media: null });

  // 1366x768 노트북을 100%, 125%, 150%로 쓸 때의 크기
  for (const [width, height] of [[1366, 625], [1093, 500], [911, 417]]) for (const tab of await boss.evaluate(() => navGroups().flatMap(g => g[1].map(x => x[0])))) {
    await boss.setViewportSize({ width, height }); await boss.evaluate(t => show(t), tab); await boss.settle();
    const [wide, view] = await boss.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (wide > view) must(false, '가로로 밀리지 않음 ' + tab + ' ' + width, wide);
  }
  must(true, '노트북 화면 배율 100·125·150%에서 가로로 밀리지 않음');
  for (const [name, page] of people) must(!page.broken, name + ' 화면 오류 없음', page.broken);
} catch (error) {
  console.error(error.message); for (const [, page] of people) await page.shot('stopped').catch(() => {}); process.exitCode = 1;
}
await browser.close();
