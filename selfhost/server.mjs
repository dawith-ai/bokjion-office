import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { MAX_ATTACHMENT_BYTES } from '../lib/document-attachments.mjs';
import { processOffice } from '../lib/office.mjs';
import { pushService, validDevice } from './push.mjs';
import {
  accountCount, authService, changePassword, consumeSignupToken, createFirstAccount,
  consumeResetToken, createResetToken, createSignupToken, normalizeEmail, resetTokenEmail, signupTokenEmail,
} from './auth.mjs';
import { backupBeforeUpdate, backupFolder, dailyBackup } from './auto-backup.mjs';
import { databasePath, officeAdapter, openDatabase } from './database.mjs';

const loopback = '127.0.0.1';
const publicRoot = new URL('../public/', import.meta.url);
const officeHome = '/office/index.html';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};
const formType = 'application/x-www-form-urlencoded';
const expiredLink = '링크가 만료되었거나 이미 사용되었습니다. 기관 관리자에게 새 링크를 요청하세요.';
const busyMessage = '시도가 많습니다. 5분 뒤 다시 시도해 주세요.';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const statusError = (status, message) => Object.assign(new Error(message), { status });

function send(res, status, body = '', headers = {}) {
  headers = { 'Content-Type': 'text/plain; charset=utf-8', ...headers };
  // 몇 해 쓴 기관은 첫 화면 자료가 수백 KB라 휴대전화에서 느리다. 글자 자료만 줄여 보낸다.
  const type = headers['Content-Type'] = headers['content-type'] ?? headers['Content-Type'];
  delete headers['content-type'];
  if (body.length > 1400 && /^text\/|json|javascript|svg/.test(type)) {
    headers.Vary = 'Accept-Encoding';
    if (/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/.test(res.req.headers['accept-encoding'] ?? '')) {
      body = gzipSync(body, { level: 5 });
      headers['Content-Encoding'] = 'gzip';
      if (headers['Content-Length']) headers['Content-Length'] = body.length;
    }
  }
  res.writeHead(status, headers);
  res.end(body);
}

function json(res, status, message) {
  send(res, status, JSON.stringify({ error: message }), { 'Content-Type': 'application/json; charset=utf-8' });
}

function redirect(res, path, cookie) {
  const headers = { Location: path };
  if (cookie) headers['Set-Cookie'] = cookie;
  send(res, 303, '', headers);
}

// `title` and `content` are HTML: pass anything user-derived through escapeHtml.
function page(res, status, title, content, headers = {}) {
  send(res, status, `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Dawith 복지온 · ${title}</title>
<link rel="icon" href="/brand/dawith-ci.webp"><link rel="stylesheet" href="/office/office.css?v=27"></head><body>
<a class="skip" href="#main">본문 바로가기</a><header><a class="brand" href="/" aria-label="Dawith 복지온 홈"><img src="/brand/dawith-ci.webp" alt="" width="38" height="38"><span class="brand-text"><strong>복지온</strong><small>by Dawith</small></span></a></header>
<main id="main"><section class="panel"><h1>${title}</h1>${content}</section></main></body></html>`,
  { 'Content-Type': mime['.html'], ...headers });
}

const alertHtml = message => message ? `<p class="notice" role="alert">${escapeHtml(message)}</p>` : '';
// 비밀번호 칸 아래에 두는 보이기 칸. 스크립트가 꺼져 있으면 칸만 남고 입력에는 영향이 없다.
const showPassword = `<label class="check"><input type="checkbox" onchange="for (const x of this.form.querySelectorAll('[name^=password],[name=current]')) x.type = this.checked ? 'text' : 'password'"> 비밀번호 보이기</label>`;
const newPasswordFields = `
<label for="password">새 비밀번호</label><input id="password" name="password" type="password" minlength="12" maxlength="1024" autocomplete="new-password" aria-describedby="password-help" required>
<p class="muted" id="password-help">12자 이상. 나만 아는 문장을 띄어 써도 됩니다.</p>
<label for="password2">새 비밀번호 다시 입력</label><input id="password2" name="password2" type="password" minlength="12" maxlength="1024" autocomplete="new-password" required>
${showPassword}`;

function loginPage(res, { status = 200, message = '', firstRun = false, email = '' } = {}) {
  page(res, status, '기관 업무공간 로그인', `
<p>이메일과 비밀번호로 로그인하세요. 계정이 없다면 기관 관리자에게 가입 링크를 요청하세요.</p>
${firstRun ? '<p class="notice"><a href="/auth/setup">처음 설치하셨나요? 첫 관리자 계정 만들기</a></p>' : ''}
${alertHtml(message)}
<form method="post" action="/auth/login">
<label for="email">이메일</label><input id="email" name="email" type="email" maxlength="254" autocomplete="username" value="${escapeHtml(email)}" required>
<label for="password">비밀번호</label><input id="password" name="password" type="password" maxlength="1024" autocomplete="current-password" required>
${showPassword}
<div class="actions"><button class="primary">로그인</button><a href="/demo/index.html">전체 기능 체험판</a></div>
</form>
<p class="muted"><strong>비밀번호를 잊으셨나요?</strong> 기관 관리자에게 "비밀번호 재설정 링크"를 보내 달라고 하세요. 직원 화면의 내 이름 옆에서 만들 수 있습니다.</p>`);
}

function setupPage(res, { status = 200, message = '', orgName = '', email = '', name = '', code = '' } = {}) {
  page(res, status, '첫 관리자 계정 만들기', `
<p>복지온을 처음 설치한 분이 한 번만 하는 설정입니다. 아래 칸을 채우면 기관 업무공간이 바로 열립니다. 직원 초대는 그 안에서 이어서 합니다.</p>
${alertHtml(message)}
<form method="post" action="/auth/setup">
<div id="code-box"><label for="code">설정 코드</label><input id="code" name="code" maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX" value="${escapeHtml(code)}" aria-describedby="code-help" required>
<p class="muted" id="code-help">설치할 때 화면에 나온 8자리입니다. 설치한 컴퓨터의 복지온 폴더에서 <strong>data/setup-code.txt</strong>를 열어도 볼 수 있습니다.</p></div>
<label for="org">기관 이름</label><input id="org" name="org" maxlength="80" autocomplete="organization" value="${escapeHtml(orgName)}" placeholder="예: 행복지역아동센터" required>
<label for="email">이메일 (로그인할 때 사용)</label><input id="email" name="email" type="email" maxlength="254" autocomplete="username" value="${escapeHtml(email)}" required>
<label for="name">이름</label><input id="name" name="name" maxlength="80" autocomplete="name" value="${escapeHtml(name)}" required>
${newPasswordFields}
<div class="actions"><button class="primary">계정 만들고 시작하기</button></div>
</form>
<script>
// 설치 파일이 주소의 # 뒤에 코드를 붙여 연다. # 뒤는 서버나 기록으로 가지 않는다.
const given = /^#code=([A-Za-z0-9-]{8,9})$/.exec(location.hash);
if (given) { document.getElementById('code').value = given[1]; document.getElementById('code-box').hidden = true; history.replaceState(null, '', location.pathname); document.getElementById('org').focus(); }
</script>`);
}

function signupPage(res, token, email, { status = 200, message = '', name = '' } = {}) {
  page(res, status, '직원 계정 만들기', `
<p>기관 관리자가 보낸 가입 링크입니다. 이름과 비밀번호를 정하면 바로 로그인됩니다. 이어서 기관 업무공간이 열립니다.</p>
<p class="notice" id="kakao" hidden>카카오톡 안에서 열렸습니다. 다음에도 쉽게 열도록 <a>인터넷 앱으로 열어</a> 가입하세요.</p>
${alertHtml(message)}
<form method="post" action="/auth/signup">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<label for="email">이메일 (로그인할 때 사용)</label><input id="email" type="email" autocomplete="username" value="${escapeHtml(email)}" readonly>
<label for="name">이름</label><input id="name" name="name" maxlength="80" autocomplete="name" value="${escapeHtml(name)}" required>
${newPasswordFields}
<div class="actions"><button class="primary">계정 만들고 시작하기</button></div>
</form>
<script>
// 카카오톡 안의 화면은 홈 화면에 추가할 수 없고 로그인도 따로 남는다.
if (/KAKAOTALK/i.test(navigator.userAgent)) { const box = document.getElementById('kakao'); box.hidden = false; box.querySelector('a').href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.origin + '/auth/signup?token=' + document.querySelector('[name=token]').value); }
</script>`);
}

function resetPage(res, token, email, { status = 200, message = '' } = {}) {
  page(res, status, '비밀번호 다시 정하기', `
<p>기관 관리자가 보낸 링크입니다. 새 비밀번호를 정하면 바로 로그인되고, 다른 기기에서는 로그아웃됩니다.</p>
${alertHtml(message)}
<form method="post" action="/auth/reset">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<label for="email">이메일</label><input id="email" type="email" autocomplete="username" value="${escapeHtml(email)}" readonly>
${newPasswordFields}
<div class="actions"><button class="primary">비밀번호 정하고 로그인</button></div>
</form>`);
}

function expiredLinkPage(res) {
  page(res, 410, '이 링크는 쓸 수 없습니다', `<p>${expiredLink}</p>
<p>이미 비밀번호를 정했다면 로그인하세요.</p><div class="actions"><a class="button" href="/auth/login">로그인</a></div>`);
}

function passwordPage(res, user, { status = 200, message = '' } = {}) {
  page(res, status, '비밀번호 변경', `
<p>변경하면 다른 컴퓨터와 휴대폰에서는 로그아웃됩니다. 이 브라우저는 계속 쓸 수 있습니다.</p>
${alertHtml(message)}
<form method="post" action="/auth/password">
<input type="email" autocomplete="username" value="${escapeHtml(user.email)}" aria-label="이메일" readonly>
<label for="current">현재 비밀번호</label><input id="current" name="current" type="password" maxlength="1024" autocomplete="current-password" required>
${newPasswordFields}
<div class="actions"><button class="primary">비밀번호 변경</button><a class="button" href="${officeHome}">취소</a></div>
</form>`);
}

function logoutPage(res) {
  page(res, 200, '로그아웃', `<form method="post" action="/auth/logout">
<p>현재 브라우저의 로그인 세션을 종료합니다.</p>
<div class="actions"><button class="primary">로그아웃</button><a href="${officeHome}">취소</a></div></form>`);
}

function assertSameOrigin(req, origin, type) {
  const mediaType = req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  const fetchSite = req.headers['sec-fetch-site'];
  if (req.headers.origin !== origin || mediaType !== type || (fetchSite && fetchSite !== 'same-origin')) {
    throw statusError(403, '요청 출처를 확인해 주세요.');
  }
}

async function readForm(req, origin) {
  assertSameOrigin(req, origin, formType);
  return new URLSearchParams((await readBody(req, 12_000)).toString('utf8'));
}

async function readBody(req, maxBytes) {
  if (Number(req.headers['content-length']) > maxBytes) throw statusError(413, '입력 내용이 너무 깁니다.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw statusError(413, '입력 내용이 너무 깁니다.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function staticResponse(req, res, path) {
  const type = mime[extname(path)];
  if (!type || !/^\/(office|demo|brand)\/(?:[\w-]+\/)*[\w.-]+$/.test(path)) {
    return send(res, 404, '페이지를 찾을 수 없습니다.');
  }
  let data;
  try {
    data = await readFile(new URL(path.slice(1), publicRoot));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) return send(res, 404, '페이지를 찾을 수 없습니다.');
    throw error;
  }
  send(res, 200, req.method === 'HEAD' ? '' : data, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-cache',
  });
}

function loginLimiter() {
  let active = 0;
  let resetGlobal = 0;
  let resetAccounts = 0;
  let total = 0;
  const perAccount = new Map();
  return async (email, authenticate) => {
    const now = Date.now();
    if (now >= resetGlobal) {
      total = 0;
      resetGlobal = now + 60_000;
    }
    if (now >= resetAccounts) {
      perAccount.clear();
      resetAccounts = now + 5 * 60_000;
    }
    const attempts = perAccount.get(email) ?? 0;
    if (active >= 2 || total >= 60 || attempts >= 5) {
      throw statusError(429, '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.');
    }
    active++;
    total++;
    perAccount.set(email, attempts + 1);
    try {
      const session = await authenticate();
      if (session) perAccount.delete(email);
      return session;
    } finally {
      active--;
    }
  };
}

// Fixed window per key. Keys are account ids, valid token hashes or constants,
// never raw input, so callers cannot grow the map.
function attemptLimiter(limit, windowMs, message = busyMessage) {
  const windows = new Map();
  return key => {
    const now = Date.now();
    for (const [id, entry] of windows) if (entry.reset <= now) windows.delete(id);
    const entry = windows.get(key) ?? { count: 0, reset: now + windowMs };
    if (entry.count >= limit) throw statusError(429, message);
    entry.count++;
    windows.set(key, entry);
  };
}

// scrypt takes 128 MB per call, so only a few may run at once.
function hashingSlots(limit) {
  let active = 0;
  return async work => {
    if (active >= limit) throw statusError(429, '잠시 후 다시 시도해 주세요.');
    active++;
    try { return await work(); } finally { active--; }
  };
}

const setupAlphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newSetupCode = () => Array.from({ length: 8 }, () => setupAlphabet[randomInt(setupAlphabet.length)]).join('');
// 다시 켜도 첫 관리자를 만들 때까지 같은 코드를 쓴다. 설치 파일이 연 화면이 그대로 통하게 한다.
const keptSetupCode = file => {
  try { return /^[A-HJKMNP-Z2-9]{8}$/.exec(readFileSync(file, 'utf8').replace(/[\s-]/g, ''))?.[0]; } catch { return null; }
};
const digest = value => createHash('sha256').update(value).digest();
const sameSetupCode = (code, input) =>
  timingSafeEqual(digest(code), digest(String(input ?? '').replace(/[\s-]/g, '').toUpperCase()));

function getPublicOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || (value !== url.origin && value !== url.origin + '/')) {
    throw new Error('WELFARE_PUBLIC_ORIGIN must be an HTTPS origin such as https://office.example.org.');
  }
  return url;
}

export async function startServer({ port = 8080, path = databasePath(), publicOrigin, bindHost = loopback, backups = false } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('WELFARE_PORT must be an integer from 0 to 65535.');
  if (![loopback,'0.0.0.0'].includes(bindHost)) throw new Error('WELFARE_BIND must be 127.0.0.1 or 0.0.0.0.');
  let site = getPublicOrigin(publicOrigin);
  const secure = Boolean(site);
  const keepsFile = path !== ':memory:', folder = keepsFile ? backupFolder(path) : '';
  if (backups && keepsFile) {
    // 백업이 안 되면 자료 구조를 바꾸지 않고 멈춘다.
    const saved = await backupBeforeUpdate(path, folder);
    if (saved) console.log('업데이트 전 백업: ' + saved);
  }
  const sqlite = openDatabase(path);
  const db = officeAdapter(sqlite);
  const auth = authService(sqlite, secure);
  const limitedLogin = loginLimiter();
  const fiveMinutes = 5 * 60_000;
  const limitSetup = attemptLimiter(5, fiveMinutes);
  const limitSignup = attemptLimiter(5, fiveMinutes);
  const limitPassword = attemptLimiter(5, fiveMinutes);
  const limitInviteLink = attemptLimiter(30, 60_000, '요청이 많습니다. 잠시 후 다시 시도해 주세요.');
  const withHashing = hashingSlots(2);
  // 자동 시작으로 켜면 실행 창이 없으므로 코드를 자료 폴더에도 적어 둔다. Gone for good as soon as any account exists.
  const codeFile = keepsFile ? join(dirname(resolve(path)), 'setup-code.txt') : '';
  let setupCode = accountCount(sqlite) ? null : (codeFile && keptSetupCode(codeFile)) || newSetupCode();
  const closeSetup = () => { setupCode = null; if (codeFile) rmSync(codeFile, { force: true }); };
  const setupOpen = () => {
    if (setupCode && accountCount(sqlite)) closeSetup();
    return Boolean(setupCode);
  };
  const guard = backups && keepsFile ? dailyBackup({ path, folder, ready: () => accountCount(sqlite) > 0 }) : null;

  // Runs an office request for an account created in this very request.
  const officeCall = (account, org, body) => processOffice(new Request(`${site.origin}/api/office?org=${encodeURIComponent(org)}`, body
    ? { method: 'POST', headers: { origin: site.origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  db, { id: account.id, email: account.email, name: account.name }, { singleOrg: true });

  // 화면을 열었을 때와 같은 조회를 그 직원 이름으로 한다. 그래서 볼 수 있는 소식만 나온다.
  const push = pushService({ sqlite, origin: () => site.origin, notices: async (user, since) => {
    const found = [];
    for (const { org_id: org } of sqlite.prepare("SELECT org_id FROM members WHERE user_id=? AND role<>'retired'").all(user.id)) {
      const response = await processOffice(new Request(`${site.origin}/api/office?org=${encodeURIComponent(org)}&notices=1&since=${encodeURIComponent(since)}`), db, user, { singleOrg: true });
      if (!response.ok) throw new Error('notices');
      found.push(...(await response.json()).items);
    }
    return found;
  } });
  async function pushDevice(req, res, cookie) {
    const reply = data => send(res, 200, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' });
    if (!['GET', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, POST'); return json(res, 405, '지원하지 않는 요청입니다.'); }
    if (!auth.user(cookie)) return json(res, 401, '로그인이 필요합니다.');
    if (req.method === 'GET') return reply(push.status());
    assertSameOrigin(req, site.origin, 'application/json');
    const raw = (await readBody(req, 12_000)).toString('utf8'), user = auth.user(cookie);
    if (!user) return json(res, 401, '로그인이 필요합니다.');
    let input; try { input = JSON.parse(raw); } catch { throw statusError(400, '요청 형식이 올바르지 않습니다.'); }
    if (input?.remove) { push.remove(user, input.remove); return reply({ ok: true }); }
    // 앞사람이 열어 둔 화면이 지금 로그인한 사람 이름으로 등록하지 않게 한다.
    if (input?.user !== user.id) throw statusError(409, '다른 사람이 로그인했습니다. 화면을 새로 열어 주세요.');
    const device = validDevice(input?.device);
    if (!device) throw statusError(400, '이 브라우저의 알림 방식은 지원하지 않습니다.');
    push.save(user, auth.session(cookie), device);
    return reply({ ok: true });
  }

  async function postSetup(req, res, cookie) {
    const form = await readForm(req, site.origin);
    const closed = () => page(res, 409, '첫 설정이 이미 끝났습니다',
      '<p>관리자 계정이 있습니다. 로그인해 주세요.</p><div class="actions"><a class="button primary" href="/auth/login">로그인</a></div>');
    if (!setupOpen()) return closed();
    const [orgName, email, name, password] = ['org', 'email', 'name', 'password'].map(key => form.get(key));
    const retry = (status, message) => setupPage(res, { status, message, orgName, email, name, code: String(form.get('code') ?? '').slice(0, 20) });
    if (!orgName?.trim() || orgName.trim().length > 80) return retry(400, '기관 이름을 1~80자로 입력해 주세요.');
    if (password !== form.get('password2')) return retry(400, '비밀번호가 서로 다릅니다.');
    try {
      // 틀린 코드만 센다. 밖에서 아무 코드나 보내도 진짜 관리자는 기관을 만들 수 있다.
      if (!sameSetupCode(setupCode, form.get('code'))) { limitSetup('setup'); return retry(401, '설정 코드를 확인해 주세요.'); }
      const account = await withHashing(() => createFirstAccount(sqlite, email, name, password));
      if (!account) return closed();
      closeSetup();
      // If this fails (a restored database may already hold an institution), the office screen explains what to do.
      await officeCall(account, '', { action: 'create_org', name: orgName });
      return redirect(res, officeHome, auth.startSession(account, cookie));
    } catch (error) {
      if (!error.status) throw error;
      return retry(error.status, error.message);
    }
  }

  async function postSignup(req, res, cookie) {
    const form = await readForm(req, site.origin);
    const [token, name, password] = ['token', 'name', 'password'].map(key => form.get(key));
    const email = signupTokenEmail(sqlite, token);
    if (!email) return expiredLinkPage(res);
    const retry = (status, message) => signupPage(res, token, email, { status, message, name });
    if (password !== form.get('password2')) return retry(400, '비밀번호가 서로 다릅니다.');
    try {
      limitSignup(digest(token).toString('hex'));
      const account = await withHashing(() => consumeSignupToken(sqlite, token, name, password));
      if (!account) return expiredLinkPage(res);
      // Using the link accepts the invitation. With several, the person chooses on screen.
      const { invitations = [] } = await (await officeCall(account, '')).json();
      if (invitations.length === 1) await officeCall(account, invitations[0].org_id, { action: 'join' });
      return redirect(res, officeHome, auth.startSession(account, cookie));
    } catch (error) {
      if (!error.status) throw error;
      return retry(error.status, error.message);
    }
  }

  async function postReset(req, res, cookie) {
    const form = await readForm(req, site.origin);
    const [token, password] = ['token', 'password'].map(key => form.get(key));
    const email = resetTokenEmail(sqlite, token);
    if (!email) return expiredLinkPage(res);
    const retry = (status, message) => resetPage(res, token, email, { status, message });
    if (password !== form.get('password2')) return retry(400, '비밀번호가 서로 다릅니다.');
    try {
      limitSignup(digest(token).toString('hex'));
      const account = await withHashing(() => consumeResetToken(sqlite, token, password));
      if (!account) return expiredLinkPage(res);
      return redirect(res, officeHome, auth.startSession(account, cookie));
    } catch (error) {
      if (!error.status) throw error;
      return retry(error.status, error.message);
    }
  }

  async function postPassword(req, res, cookie) {
    const form = await readForm(req, site.origin);
    const user = auth.user(cookie);
    if (!user) return redirect(res, '/auth/login');
    const retry = (status, message) => passwordPage(res, user, { status, message });
    if (form.get('password') !== form.get('password2')) return retry(400, '비밀번호가 서로 다릅니다.');
    try {
      limitPassword(user.id);
      const account = await withHashing(() =>
        changePassword(sqlite, user.id, form.get('current'), form.get('password')));
      if (!account) return retry(401, '현재 비밀번호를 확인해 주세요.');
      const session = auth.startSession(account, cookie);
      return page(res, 200, '비밀번호 변경', `<p role="status">비밀번호를 변경했습니다.</p>
<p>다른 기기에서는 새 비밀번호로 다시 로그인해 주세요.</p>
<div class="actions"><a class="button primary" href="${officeHome}">업무공간으로 돌아가기</a></div>`,
      session ? { 'Set-Cookie': session } : {});
    } catch (error) {
      if (!error.status) throw error;
      return retry(error.status, error.message);
    }
  }

  // 기관 관리자에게만 자동 백업 상태를 알린다.
  function backupStatus(res, cookie) {
    const user = auth.user(cookie);
    if (!user) return json(res, 401, '로그인이 필요합니다.');
    if (!sqlite.prepare("SELECT 1 FROM members WHERE user_id=? AND role='admin'").get(user.id)) return json(res, 403, '기관 관리자만 볼 수 있습니다.');
    return send(res, 200, JSON.stringify(guard ? { supported: true, ...guard.status() } : { supported: false }), { 'Content-Type': 'application/json; charset=utf-8' });
  }

  // Sign-up link for { email }, password reset link for { userId }.
  async function accountLink(req, res, cookie, kind) {
    const reply = (status, data) => send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' });
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST');
      return json(res, 405, '지원하지 않는 요청입니다.');
    }
    if (!auth.user(cookie)) return json(res, 401, '로그인이 필요합니다.');
    if (req.method === 'GET') return reply(200, { supported: true });
    assertSameOrigin(req, site.origin, 'application/json');
    const raw = (await readBody(req, 12_000)).toString('utf8');
    let input;
    try { input = JSON.parse(raw); } catch { throw statusError(400, '요청 형식이 올바르지 않습니다.'); }
    const user = auth.user(cookie);
    if (!user) return json(res, 401, '로그인이 필요합니다.');
    limitInviteLink(user.id);
    const { token, expiresAt } = kind === 'reset' ? createResetToken(sqlite, input?.userId, user.id) : createSignupToken(sqlite, input?.email, user.id);
    return reply(201, { url: `${site.origin}/auth/${kind}?token=${token}`, expiresAt: new Date(expiresAt).toISOString() });
  }

  const server = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (!site || req.headers.host !== site.host || !req.url?.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) {
      return send(res, 400, '요청 주소를 확인해 주세요.');
    }
    const url = new URL(site.origin + req.url);
    const pathName = url.pathname;
    const cookie = req.headers.cookie;
    const api = pathName === '/api/office';
    const wantsJson = api || ['/auth/invite-link', '/auth/reset-link', '/auth/backup', '/auth/push'].includes(pathName);
    // The link token is in this page's address, so never send the path onward.
    // Not no-referrer: browsers would then submit the form with `Origin: null`.
    if (['/auth/signup', '/auth/reset'].includes(pathName)) res.setHeader('Referrer-Policy', 'strict-origin');
    try {
      if (api) {
        if (!['GET', 'POST'].includes(req.method)) {
          res.setHeader('Allow', 'GET, POST');
          return json(res, 405, '지원하지 않는 요청입니다.');
        }
        let user = auth.user(cookie);
        if (!user) return json(res, 401, '로그인이 필요합니다.');
        const options = { method: req.method };
        if (req.method === 'POST') {
          const upload = url.searchParams.get('attachment') === 'upload';
          const type = upload ? 'application/octet-stream' : 'application/json';
          assertSameOrigin(req, site.origin, type);
          options.headers = { origin: site.origin, 'Content-Type': type };
          options.body = await readBody(req, upload ? MAX_ATTACHMENT_BYTES : 200_000);
          user = auth.user(cookie);
          if (!user) return json(res, 401, '로그인이 필요합니다.');
        }
        const response = await processOffice(new Request(url, options), db, user, { singleOrg: true });
        return send(res, response.status, Buffer.from(await response.arrayBuffer()), Object.fromEntries(response.headers));
      }
      if (pathName === '/auth/login' && req.method === 'POST') {
        const form = await readForm(req, site.origin);
        const email = normalizeEmail(form.get('email'));
        const session = await limitedLogin(email, () => auth.login(email, form.get('password'), cookie));
        if (!session) return loginPage(res, { status: 401, message: '이메일 또는 비밀번호를 확인해 주세요.', firstRun: setupOpen(), email: String(form.get('email') ?? '').slice(0, 254) });
        return redirect(res, officeHome, session);
      }
      if (pathName === '/auth/logout' && req.method === 'POST') {
        assertSameOrigin(req, site.origin, formType);
        return redirect(res, '/auth/login', auth.logout(cookie));
      }
      if (pathName === '/auth/invite-link') return await accountLink(req, res, cookie, 'signup');
      if (pathName === '/auth/push') return await pushDevice(req, res, cookie);
      if (pathName === '/auth/reset-link') return await accountLink(req, res, cookie, 'reset');
      if (req.method === 'POST') {
        if (pathName === '/auth/setup') return await postSetup(req, res, cookie);
        if (pathName === '/auth/signup') return await postSignup(req, res, cookie);
        if (pathName === '/auth/reset') return await postReset(req, res, cookie);
        if (pathName === '/auth/password') return await postPassword(req, res, cookie);
      }
      if (!['GET', 'HEAD'].includes(req.method)) return send(res, 405, '지원하지 않는 요청입니다.');
      // 아직 아무도 없는 서버는 첫 설정부터 연다.
      if (['/', '/office', '/office/', officeHome].includes(pathName) && setupOpen()) return redirect(res, '/auth/setup');
      if (pathName === '/' || pathName === '/office' || pathName === '/office/') return redirect(res, officeHome);
      if (pathName === '/demo' || pathName === '/demo/') return redirect(res, '/demo/index.html');
      if (pathName === '/signin-with-chatgpt') return redirect(res, '/auth/login');
      if (pathName === '/signout-with-chatgpt') return redirect(res, '/auth/logout');
      if (pathName === '/auth/login') return auth.user(cookie) ? redirect(res, officeHome) : loginPage(res, { firstRun: setupOpen() });
      if (pathName === '/auth/setup') return setupOpen() ? setupPage(res) : redirect(res, '/auth/login');
      if (pathName === '/auth/signup') {
        const token = url.searchParams.get('token');
        const email = signupTokenEmail(sqlite, token);
        return email ? signupPage(res, token, email) : expiredLinkPage(res);
      }
      if (pathName === '/auth/reset') {
        const token = url.searchParams.get('token');
        const email = resetTokenEmail(sqlite, token);
        return email ? resetPage(res, token, email) : expiredLinkPage(res);
      }
      if (pathName === '/auth/password') {
        const user = auth.user(cookie);
        return user ? passwordPage(res, user) : redirect(res, '/auth/login');
      }
      if (pathName === '/auth/backup') return backupStatus(res, cookie);
      if (pathName === '/auth/logout') return auth.user(cookie) ? logoutPage(res) : redirect(res, '/auth/login');
      return await staticResponse(req, res, pathName);
    } catch (error) {
      if (error.status === 413) {
        res.setHeader('Connection', 'close');
        // Closing mid-upload resets the connection, and the browser would show a
        // network error instead of this message. Read a moderate remainder first.
        if (!req.complete && Number(req.headers['content-length']) <= 32 * 1024 * 1024) {
          await new Promise(done => { req.once('end', done).once('close', done).once('error', done); req.resume(); });
        }
      }
      if (!error.status) console.error('Self-host request failed:', error?.name);
      const message = error.status ? error.message : '처리 중 오류가 발생했습니다. 다시 시도해 주세요.';
      return wantsJson ? json(res, error.status || 500, message) : send(res, error.status || 500, message,
        { 'Content-Type': 'text/plain; charset=utf-8' });
    }
  });

  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(port, bindHost, resolveListen);
    });
    if (!site) site = new URL(`http://${loopback}:${server.address().port}`);
    if (codeFile) {
      if (setupCode) writeFileSync(codeFile, `${setupCode.slice(0, 4)}-${setupCode.slice(4)}\n`, { mode: 0o600 });
      else rmSync(codeFile, { force: true });
    }
    void guard?.tick();
    if (keepsFile) push.start();
    server.on('close', () => { guard?.stop(); push.stop(); if (sqlite.isOpen) sqlite.close(); });
    return { server, url: site.origin, port: server.address().port, setupCode };
  } catch (error) {
    guard?.stop();
    push.stop();
    if (server.listening) server.close(); // 닫히면서 DB도 닫는다.
    if (sqlite.isOpen) sqlite.close();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { url, port, server, setupCode } = await startServer({
      port: process.env.WELFARE_PORT === undefined ? 8080 : Number(process.env.WELFARE_PORT),
      publicOrigin: process.env.WELFARE_PUBLIC_ORIGIN,
      bindHost: process.env.WELFARE_BIND || loopback,
      backups: process.env.WELFARE_AUTO_BACKUP !== 'off',
    });
    console.log(`복지온: ${url}/ (HTTP listener ${process.env.WELFARE_BIND || loopback}:${port})`);
    if (setupCode) {
      console.log(`첫 관리자 설정 코드: ${setupCode.slice(0, 4)}-${setupCode.slice(4)}  (계정이 하나도 없을 때만 쓸 수 있습니다)`);
      console.log(`첫 관리자 계정 만들기: ${url}/auth/setup`);
    }
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
