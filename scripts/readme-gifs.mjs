// README의 GIF와 그림을 가상 자료로 다시 찍는다. 화면이 바뀌면 다시 실행한다.
//   node scripts/readme-gifs.mjs            모두
//   node scripts/readme-gifs.mjs leave pay  이름을 고른 것만
// Chrome, ffmpeg, cwebp, openssl과 playwright-core가 필요하다. 저장소에는 설치하지 않으므로 PLAYWRIGHT_AT으로 설치한 폴더를 알려 준다.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../selfhost/server.mjs';

const { chromium } = createRequire(join(resolve(process.env.PLAYWRIGHT_AT || '.'), 'x.js'))('playwright-core');
const root = fileURLToPath(new URL('../', import.meta.url)), out = join(root, 'docs/assets/readme'), work = mkdtempSync(join(tmpdir(), 'bokjion-gif-'));
const lead = 0, staff = 1, finance = 2, admin = 3;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.wasm': 'application/wasm', '.json': 'application/json', '.woff2': 'font/woff2' };

execFileSync(process.execPath, [join(root, 'scripts/build-demo.mjs')]);
const web = http.createServer((req, res) => {
  const path = decodeURI(req.url.split('?')[0]).replace(/\/$/, '/index.html');
  try { const body = readFileSync(join(root, 'demo-dist', path)); res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream'); res.end(body); } catch { res.statusCode = 404; res.end(); }
});
await new Promise(done => web.listen(0, '127.0.0.1', done));
const demo = `http://127.0.0.1:${web.address().port}/`;

// 화면 한 장씩 찍고 머무는 시간을 적어 둔다. 실제 속도와 상관없이 고르게 움직인다.
async function camera(browser, name, { width = 1040, height = 700, ...options } = {}) {
  const context = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width, height }, ignoreHTTPSErrors: true, permissions: ['clipboard-read', 'clipboard-write'], ...options });
  const page = await context.newPage(), dir = join(work, name), frames = [], touch = !!options.hasTouch;
  let x = width * 0.62, y = height * 0.6;
  mkdirSync(dir); page.setDefaultTimeout(8000);
  page.on('dialog', dialog => void dialog.accept());
  const broken = []; page.on('pageerror', error => broken.push(error.message));
  const quiet = () => page.waitForFunction(() => typeof data === 'undefined' || !busy).then(() => page.waitForTimeout(250));
  const cursor = press => page.evaluate(([x, y, press, touch]) => {
    let box = document.getElementById('gif-cursor');
    if (!box) { box = document.createElement('div'); box.id = 'gif-cursor'; box.popover = 'manual'; box.style.cssText = 'all:initial;position:fixed;inset:auto;pointer-events:none;overflow:visible;border:0;padding:0;margin:0;background:none'; document.documentElement.append(box); }
    box.innerHTML = touch
      ? `<div style="width:34px;height:34px;margin:-17px;border-radius:50%;background:rgba(23,89,78,${press ? 0.45 : 0.2});border:2px solid rgba(23,89,78,.75);box-sizing:border-box"></div>`
      : `${press ? '<div style="position:absolute;width:32px;height:32px;margin:-16px;border-radius:50%;background:rgba(23,89,78,.28)"></div>' : ''}<svg style="position:absolute" width="22" height="28" viewBox="0 0 22 28"><path d="M1 1v21l5.6-5 3.7 8.6 4-1.7-3.7-8.4H18z" fill="#111" stroke="#fff" stroke-width="1.6"/></svg>`;
    box.style.left = x + 'px'; box.style.top = y + 'px';
    if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); // 미리보기 창 위에도 보이게 맨 앞으로
  }, [x, y, press, touch]);
  const shot = async (ms, press = false) => { await cursor(press); const file = join(dir, String(frames.length).padStart(4, '0') + '.png'); await page.screenshot({ path: file }); frames.push([file, ms]); };
  const top = target => target.evaluate(el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
  async function reveal(target, at = 0.45, always = false) {
    const [, y0, , h] = await top(target), from = await page.evaluate(() => scrollY);
    if (!always && y0 > height * 0.14 && y0 + Math.min(h, 60) < height * (touch ? 0.6 : 0.88)) return;
    const to = from + y0 - height * at;
    for (const part of [0.15, 0.5, 0.85, 1]) { await page.evaluate(v => scrollTo(0, v), from + (to - from) * part); await shot(60); }
    await shot(350);
  }
  const point = async (target, side = 0.5) => {
    await reveal(target); const [left, topY, w, h] = await top(target), [x0, y0] = [x, y], tx = left + w * side, ty = topY + h / 2;
    for (const part of [0.25, 0.6, 0.9, 1]) { x = x0 + (tx - x0) * part; y = y0 + (ty - y0) * part; await shot(50); }
  };
  const cam = {
    page, quiet, hold: ms => shot(ms), reveal, point,
    async click(target, after = 700) { await point(target); await shot(160, true); await target.click(); await quiet(); await shot(after); },
    async type(target, text, after = 300) {
      await point(target, 0.25); await target.click();
      for (let i = 0; i < text.length; i += 3) { await page.keyboard.insertText(text.slice(i, i + 3)); await shot(90); }
      await shot(after);
    },
    async pick(target, value, after = 500) { await point(target); await shot(160, true); await target.selectOption(value); await quiet(); await shot(after); },
    async fill(target, value, after = 400) { await point(target, 0.25); await target.fill(value); await target.dispatchEvent('change'); await quiet(); await shot(after); },
    async as(person, tab = 'home') {
      await page.goto(demo); await page.waitForFunction(() => typeof data !== 'undefined' && data?.organization && !busy, null, { timeout: 30000 });
      const who = page.locator('select').first(); await page.evaluate(() => { window.before = true; }); await who.selectOption({ index: person }); // 직원을 바꾸면 화면을 새로 연다.
      await page.waitForFunction(() => !window.before && typeof data !== 'undefined' && data?.organization && !busy, null, { timeout: 30000 }); await quiet();
      await page.evaluate(tab => { // 체험판 줄과 시작 안내는 기능 설명에 필요 없다.
        const bar = document.querySelector('select').closest('body > *'); bar.style.display = 'none'; data.onboarding.marks.push('guide_hidden'); show(tab);
      }, tab); await quiet();
    },
    async save() {
      if (broken.length) throw new Error('화면 오류: ' + broken.join(', '));
      frames.push([frames.at(-1)[0], 1600]);
      const list = join(dir, 'list.txt'); writeFileSync(list, frames.map(([file, ms]) => `file '${file}'\nduration ${ms / 1000}`).join('\n') + `\nfile '${frames.at(-1)[0]}'\n`);
      const file = join(out, name + '.gif');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-filter_complex', '[0:v]split[a][b];[a]palettegen=max_colors=96:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-fps_mode', 'vfr', file]);
      console.log(name.padEnd(10), frames.length + '장', (frames.reduce((n, f) => n + f[1], 0) / 1000).toFixed(1) + '초', Math.round(statSync(file).size / 1024) + 'KB');
      await context.close();
    },
  };
  return cam;
}
const nav = (page, tab) => page.locator(`#office-nav [data-tab="${tab}"]`);

const scenes = {
  // 설치한 뒤 첫날: 기관 이름을 넣고 직원을 초대한다. 진짜 서버를 https 주소처럼 연다.
  async start(browser) {
    const server = await startServer({ path: join(work, 'office.sqlite'), port: 0, publicOrigin: 'https://office.example.org' });
    const key = join(work, 'key.pem'), cert = join(work, 'cert.pem'), port = Number(new URL(server.url.replace('office.example.org', '127.0.0.1')).port) || server.port;
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=office.example.org', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const front = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => req.pipe(http.request({ port, host: '127.0.0.1', path: req.url, method: req.method, headers: req.headers }, back => { res.writeHead(back.statusCode, back.headers); back.pipe(res); })));
    await new Promise(done => front.listen(0, '127.0.0.1', done));
    const own = await chromium.launch({ channel: 'chrome', args: [`--host-resolver-rules=MAP office.example.org:443 127.0.0.1:${front.address().port}`] });
    const c = await camera(own, 'start'), { page } = c, field = name => page.locator(`[name=${name}]`);
    await page.goto('https://office.example.org/auth/setup#code=' + server.setupCode); await page.waitForTimeout(400); await c.hold(900);
    await c.type(field('org'), '햇살지역아동센터'); await c.type(field('email'), 'center@example.org'); await c.type(field('name'), '김하늘');
    await c.type(field('password'), '우리 동네 햇살 가득한 집'); await c.type(field('password2'), '우리 동네 햇살 가득한 집');
    await c.click(page.locator('form button.primary'), 1500);
    await page.waitForFunction(() => typeof data !== 'undefined' && data?.organization && !busy, null, { timeout: 30000 }); await page.evaluate(() => { data.onboarding.marks.push('preset_skipped'); render(); });
    await c.click(page.locator('.start-guide [data-tab=members]'), 700);
    await c.type(page.locator('form[data-action=invite] [name=email]'), 'gaon@example.org');
    await c.click(page.locator('form[data-action=invite] button.primary'), 300); await page.waitForTimeout(900); await c.hold(2200);
    await c.save(); await own.close(); front.close(); server.server.close();
  },
  async approve(browser) {
    const c = await camera(browser, 'approve'), { page } = c; await c.as(lead); await c.hold(900);
    await c.click(page.locator('.todo li', { hasText: '팥죽' }).locator('[data-doc]'), 1400);
    await c.type(page.locator('.doc-decide textarea'), '필요한 재료비로 확인했습니다.'); await c.click(page.locator('[data-decision=approve]'), 500);
    await page.evaluate(() => scrollTo(0, 0)); await c.hold(2200); await c.save();
  },
  async sheets(browser) {
    const c = await camera(browser, 'sheets', { height: 760 }), { page } = c; await c.as(admin);
    await page.addStyleTag({ content: '.doc-decide{display:none!important}' }); // 서식만 보이게
    const ids = await page.evaluate(() => ['공문', '사업 계획서', '업무 협조', '회의록', '지출 품의', '휴가 신청', '업무일지'].map(kind => data.documents.find(d => d.kind === kind)?.id));
    if (ids.includes(undefined)) throw new Error('체험판에 없는 문서 종류가 있습니다.');
    for (const id of ids) {
      await page.evaluate(id => { selected = id; show('docs'); selected = id; render(); }, id); await quietSheet(c);
      await c.hold(1500);
    }
    await c.save();
  },
  async write(browser) {
    const c = await camera(browser, 'write'), { page } = c; await c.as(staff); await c.hold(600); await c.click(nav(page, 'write'), 700);
    await c.click(page.locator('label,button', { hasText: /^회의록/ }).first(), 900); await c.type(page.locator('#title'), '1월 자원봉사자 모임', 100);
    const [when, where, people, topic] = await page.locator('[data-kind-fields] input').all();
    await c.fill(when, new Date().getFullYear() + 1 + '-01-06T14:00', 150); await c.type(where, '2층 회의실', 100); await c.type(people, '팀장, 자원봉사자 6명', 100); await c.type(topic, '겨울방학 활동 나누기', 100);
    await c.click(page.locator('[data-kind-example]').first(), 1300); await c.click(page.locator('[data-preview-draft]'), 2600); await c.save();
  },
  async mobile(browser) {
    const c = await camera(browser, 'mobile', { width: 390, height: 780, hasTouch: true, isMobile: true }), { page } = c; await c.as(lead); await c.hold(800);
    await c.click(page.locator('.todo li', { hasText: '휴가 신청' }).locator('[data-doc]').first(), 1500);
    await c.type(page.locator('.doc-decide textarea'), '확인했습니다.'); await c.click(page.locator('[data-decision=approve]'), 500);
    await page.evaluate(() => scrollTo(0, 0)); await c.hold(2000); await c.save();
  },
  async leave(browser) {
    const c = await camera(browser, 'leave'), { page } = c; await c.as(staff); await c.reveal(page.locator('[data-help-hr=leave]')); await c.click(page.locator('[data-help-hr=leave]'), 700);
    const form = page.locator('form[data-action=hr_submit]');
    await c.click(form.locator('[data-leave-part=pm]'), 900); await c.fill(form.locator('[name=workDate]'), await page.evaluate(() => { // 이미 신청한 날과 주말을 피한다.
      const day = new Date(); do day.setDate(day.getDate() + 1); while ([0, 6].includes(day.getDay()) || data.documents.some(d => d.title.includes(day.toLocaleDateString('sv')))); return day.toLocaleDateString('sv');
    }));
    await c.type(form.locator('[name=reason]'), '아이 학교 상담'); await c.pick(form.locator('[name=approver1]'), { index: await approver(form, '오세진') });
    await c.click(form.locator('button.primary'), 2600); await c.save();
  },
  async expense(browser) {
    const c = await camera(browser, 'expense'), { page } = c; await c.as(finance); await c.hold(700);
    await c.click(page.locator('[data-flow-expense]').first(), 1200); const form = page.locator('form[data-action=expense_resolve]');
    await c.type(form.locator('input:not([type=hidden]):visible').first(), '햇살상회');
    await c.pick(form.locator('[name=approver1]'), { index: await approver(form, '한지윤') }); await c.click(form.locator('button.primary').first(), 2600); await c.save();
  },
  async ledger(browser) {
    const c = await camera(browser, 'ledger'), { page } = c; await c.as(finance, 'accounting');
    for (const kind of ['cash', 'bank', 'statutory']) {
      const tab = page.locator(`[data-ledger-kind=${kind}]`); await c.reveal(tab, 0.2, true); await c.click(tab, 500);
      await c.reveal(page.locator('.book-sheet').first(), 0.12, true); await c.hold(1900);
    }
    await c.save();
  },
  async letters(browser) {
    const c = await camera(browser, 'letters'), { page } = c; await c.as(finance, 'letters'); await c.hold(700);
    await c.click(page.locator('summary', { hasText: '받은 공문 접수하기' }), 700); const form = page.locator('form[data-action=letter_receive]');
    await c.type(form.locator('[name=sender]'), '햇살구청 위생과'); await c.type(form.locator('[name=title]'), '겨울철 급식 위생 점검 안내');
    await c.pick(form.locator('[name=handlerId]'), 'demo-staff'); await c.click(form.locator('button.primary'), 1500);
    await c.click(nav(page, 'letters'), 400); await c.reveal(page.locator('.book-sheet').first(), 0.12, true); await c.hold(2200); await c.save();
  },
  async pay(browser) {
    const c = await camera(browser, 'pay'), { page } = c; await c.as(finance, 'payroll'); await page.waitForTimeout(500); await c.hold(1000);
    await c.click(page.locator('form[data-action=pay_make] button').first(), 1800);
    await page.evaluate(() => show('payroll')); await c.quiet(); const mine = page.locator('[data-pay-mine]').first(); await c.reveal(mine); await c.click(mine, 1200); await c.hold(1400); await c.save();
  },
  async help(browser) {
    const c = await camera(browser, 'help'), { page } = c; await c.as(staff, 'help'); await c.hold(600);
    await c.type(page.locator('main input[type=search],main input').first(), '영수증', 1100); const item = page.locator('main summary:visible').first();
    if (await item.evaluate(el => !el.parentElement.open)) await c.click(item, 1800); await c.click(page.locator('main details[open] button:visible').first(), 1900); await c.save();
  },
  async import(browser) {
    const c = await camera(browser, 'import'), { page } = c; await c.as(finance, 'budget'); await c.hold(600); await c.click(page.locator('[data-migration-open=budgets]'), 900);
    const cells = [['사업명', '예산과목', '재원', '금액'], ['경로식당', '사업비 / 소모품비', '보조금', '3,600,000'], ['방과후 공부방', '사업비 / 간식비', '후원금', '2,400,000'], ['주민조직화', '사업비 / 홍보비', '후원금', '900,000']].map(row => row.join('\t')).join('\n');
    const paste = page.locator('[name=migrationText]'); await c.point(paste, 0.3); await paste.click(); await paste.fill(cells); await c.hold(1100);
    await c.click(page.locator('[data-migration-read]'), 1200); await c.click(page.locator('[data-migration-check]'), 1500);
    await c.click(page.locator('[data-migration-commit]'), 900); await c.quiet(); await c.hold(1700); await c.save();
  },
  async customize(browser) {
    const c = await camera(browser, 'customize'), { page } = c; await c.as(admin, 'settings'); await c.hold(700);
    await c.click(page.locator('[data-org-color="#1f4b7a"]'), 700); await c.click(page.locator('button', { hasText: '색 저장' }), 1300);
    await c.reveal(page.locator('[data-org-tab=modules]'), 0.2); await c.click(page.locator('[data-org-tab=modules]'), 900);
    await c.click(page.locator('main form input[type=checkbox]').nth(2), 600); await c.click(page.locator('main form button.primary').first(), 2000); await c.save();
  },
  // 움직이지 않는 그림: 맨 위 대표 그림과 접어 둔 설명에 쓰는 화면.
  async stills(browser) {
    const webp = (file, name) => execFileSync('cwebp', ['-quiet', '-q', '82', file, '-o', join(out, name + '.webp')]);
    const wide = await camera(browser, 'stills', { width: 1200, height: 825 }), { page } = wide, file = name => join(work, name + '.png');
    const views = [['presets', admin, 'settings', () => page.locator('[data-org-tab=presets]').click()], ['metrics', lead, 'performance'], ['audit', admin, 'audit', () => page.locator('button', { hasText: '기록 검증' }).click()]];
    for (const [name, person, tab, act] of views) {
      await wide.as(person, tab); await act?.(); await wide.quiet(); await page.waitForTimeout(500); await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: file(name) }); webp(file(name), name);
    }
    const open = async (c, person, title) => { await c.as(person, 'docs'); await c.page.locator('main [data-doc]', { hasText: title }).first().click(); await c.quiet(); await c.page.evaluate(() => scrollTo(0, 0)); await c.page.waitForTimeout(400); };
    const desk = await camera(browser, 'desk', { width: 1440, height: 911, deviceScaleFactor: 2 }), phone = await camera(browser, 'phone', { width: 390, height: 780, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await open(desk, lead, '이웃 식탁'); await desk.page.screenshot({ path: file('desk') });
    await open(phone, lead, '휴가 신청'); await phone.page.screenshot({ path: file('phone') });
    const src = name => 'data:image/png;base64,' + readFileSync(file(name)).toString('base64');
    await page.setViewportSize({ width: 1700, height: 1063 });
    await page.setContent(`<body style="margin:0;height:1063px;background:#dbe5df;position:relative"><img src="${src('desk')}" style="position:absolute;left:66px;top:66px;width:1394px;border-radius:14px;box-shadow:0 24px 60px rgba(23,60,50,.18)"><img src="${src('phone')}" style="position:absolute;left:1238px;top:224px;width:376px;border:10px solid #1d2624;border-radius:44px;box-shadow:0 24px 60px rgba(23,60,50,.28)"></body>`);
    await page.waitForTimeout(300); await page.screenshot({ path: file('hero') }); webp(file('hero'), 'hero'); console.log('stills     4장');
  },
};
const quietSheet = c => c.quiet().then(() => c.page.evaluate(() => { const sheet = document.querySelector('.doc-print-sheet'); scrollTo(0, sheet ? sheet.getBoundingClientRect().top + scrollY - 80 : 0); }));
const approver = async (form, name) => (await form.locator('[name=approver1] option').allInnerTexts()).findIndex(x => x.includes(name));

const picked = process.argv.slice(2), names = picked.length ? picked : Object.keys(scenes);
const browser = await chromium.launch({ channel: 'chrome' });
async function lane() { for (let name; (name = names.shift());) try { await scenes[name](browser); } catch (error) { console.error(name + ' 실패: ' + error.message.split('\n').slice(0, 4).join(' ')); process.exitCode = 1; } }
await Promise.all([lane(), lane()]);
await browser.close(); web.close(); rmSync(work, { recursive: true, force: true });
process.exit();
