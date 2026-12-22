import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_ATTACHMENT_BYTES } from '../lib/document-attachments.mjs';
import { processOffice } from '../lib/office.mjs';
import { authService, normalizeEmail } from './auth.mjs';
import { databasePath, officeAdapter, openDatabase } from './database.mjs';

const loopback = '127.0.0.1';
const publicRoot = new URL('../public/', import.meta.url);
const officeHome = '/office/index.html';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};
const statusError = (status, message) => Object.assign(new Error(message), { status });

function send(res, status, body = '', headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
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

function page(res, status, title, content) {
  send(res, status, `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Dawith 복지온 · ${title}</title>
<link rel="icon" href="/brand/dawith-ci.webp"><link rel="stylesheet" href="/office/office.css?v=11"></head><body>
<a class="skip" href="#main">본문 바로가기</a><header><a class="brand" href="/" aria-label="Dawith 복지온 홈"><img src="/brand/dawith-ci.webp" alt="" width="38" height="38"><span class="brand-text"><strong>복지온</strong><small>by Dawith</small></span></a></header>
<main id="main"><section class="panel"><h1>${title}</h1>${content}</section></main></body></html>`,
  { 'Content-Type': mime['.html'] });
}

function loginPage(res, status = 200, message = '') {
  page(res, status, '기관 업무공간 로그인', `
<p>서버 관리자가 발급한 계정으로 로그인하세요.</p>
${message ? `<p role="alert">${message}</p>` : ''}
<form method="post" action="/auth/login">
<label for="email">이메일</label><input id="email" name="email" type="email" maxlength="254" autocomplete="username" required>
<label for="password">비밀번호</label><input id="password" name="password" type="password" maxlength="1024" autocomplete="current-password" required>
<div class="actions"><button class="primary">로그인</button><a href="/demo/index.html">전체 기능 체험판</a></div>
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

function getPublicOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || (value !== url.origin && value !== url.origin + '/')) {
    throw new Error('WELFARE_PUBLIC_ORIGIN must be an HTTPS origin such as https://office.example.org.');
  }
  return url;
}

export async function startServer({ port = 8080, path = databasePath(), publicOrigin, bindHost = loopback } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('WELFARE_PORT must be an integer from 0 to 65535.');
  if (![loopback,'0.0.0.0'].includes(bindHost)) throw new Error('WELFARE_BIND must be 127.0.0.1 or 0.0.0.0.');
  let site = getPublicOrigin(publicOrigin);
  const secure = Boolean(site);
  const sqlite = openDatabase(path);
  const db = officeAdapter(sqlite);
  const auth = authService(sqlite, secure);
  const limitedLogin = loginLimiter();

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
        const response = await processOffice(new Request(url, options), db, user);
        return send(res, response.status, Buffer.from(await response.arrayBuffer()), Object.fromEntries(response.headers));
      }
      if (pathName === '/auth/login' && req.method === 'POST') {
        assertSameOrigin(req, site.origin, 'application/x-www-form-urlencoded');
        const form = new URLSearchParams((await readBody(req, 12_000)).toString('utf8'));
        const email = normalizeEmail(form.get('email'));
        const session = await limitedLogin(email, () => auth.login(email, form.get('password'), cookie));
        if (!session) return loginPage(res, 401, '이메일 또는 비밀번호를 확인해 주세요.');
        return redirect(res, officeHome, session);
      }
      if (pathName === '/auth/logout' && req.method === 'POST') {
        assertSameOrigin(req, site.origin, 'application/x-www-form-urlencoded');
        return redirect(res, '/auth/login', auth.logout(cookie));
      }
      if (!['GET', 'HEAD'].includes(req.method)) return send(res, 405, '지원하지 않는 요청입니다.');
      if (pathName === '/' || pathName === '/office' || pathName === '/office/') return redirect(res, officeHome);
      if (pathName === '/demo' || pathName === '/demo/') return redirect(res, '/demo/index.html');
      if (pathName === '/signin-with-chatgpt') return redirect(res, '/auth/login');
      if (pathName === '/signout-with-chatgpt') return redirect(res, '/auth/logout');
      if (pathName === '/auth/login') return auth.user(cookie) ? redirect(res, officeHome) : loginPage(res);
      if (pathName === '/auth/logout') return auth.user(cookie) ? logoutPage(res) : redirect(res, '/auth/login');
      return await staticResponse(req, res, pathName);
    } catch (error) {
      if (error.status === 413) res.setHeader('Connection', 'close');
      if (!error.status) console.error('Self-host request failed:', error?.name);
      const message = error.status ? error.message : '처리 중 오류가 발생했습니다. 다시 시도해 주세요.';
      return api ? json(res, error.status || 500, message) : send(res, error.status || 500, message,
        { 'Content-Type': 'text/plain; charset=utf-8' });
    }
  });

  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(port, bindHost, resolveListen);
    });
    if (!site) site = new URL(`http://${loopback}:${server.address().port}`);
    server.on('close', () => sqlite.close());
    return { server, url: site.origin, port: server.address().port };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { url, port, server } = await startServer({
      port: process.env.WELFARE_PORT === undefined ? 8080 : Number(process.env.WELFARE_PORT),
      publicOrigin: process.env.WELFARE_PUBLIC_ORIGIN,
      bindHost: process.env.WELFARE_BIND || loopback,
    });
    console.log(`복지온: ${url}/ (HTTP listener ${process.env.WELFARE_BIND || loopback}:${port})`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
