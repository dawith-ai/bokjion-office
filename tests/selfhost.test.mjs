import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAX_ATTACHMENT_BYTES } from '../lib/document-attachments.mjs';
import { openDatabase, officeAdapter } from '../selfhost/database.mjs';
import { startServer } from '../selfhost/server.mjs';

const adminEmail = 'admin@example.org';
const workerEmail = 'worker@example.org';
const password = 'test only secret phrase';
const newPassword = 'changed test secret phrase';

function pastRequest(port, pathname, headers) {
  return new Promise((resolve, reject) => {
    const req = request({ port, host: '127.0.0.1', path: pathname, headers }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

test('the SQLite batch returns read rows and rolls back failed writes', () => {
  const sqlite = openDatabase(':memory:');
  try {
    const db = officeAdapter(sqlite);
    const insert = (id, name) => db.prepare('INSERT INTO organizations VALUES (?,?,?)').bind(id, name, '2025-01-01');
    assert.throws(() => db.batch([insert('id', 'example'), insert('id', 'duplicate')]));
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM organizations').bind().first().count, 0);
    const [write, read] = db.batch([insert('id', 'example'), db.prepare('SELECT id FROM organizations').bind()]);
    assert.equal(write.meta.changes, 1);
    assert.equal(read.results[0].id, 'id');
  } finally {
    sqlite.close();
  }
});

test('local sign-in, invitations, office data, backup and session lifecycle over HTTP', async () => {
  const root = await mkdtemp(join(tmpdir(), 'welfare-selfhost-'));
  const path = join(root, 'data', 'office.sqlite');
  let server;
  let url;
  let port;
  const cli = (args, input) => execFileSync(process.execPath, ['selfhost/cli.mjs', ...args], {
    env: { ...process.env, WELFARE_DB: path }, input, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const start = async () => {
    ({ server, url, port } = await startServer({ path, port: 0 }));
    assert.equal(server.address().address, '127.0.0.1');
  };
  const stop = () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  const app = (route, options) => fetch(url + route, { ...options, redirect: 'manual' });
  const api = (cookie, org = '', action, origin = url) => app('/api/office' + (org ? '?org=' + org : ''), {
    method: action ? 'POST' : 'GET',
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(action ? { origin, 'Content-Type': 'application/json' } : {}),
    },
    ...(action ? { body: JSON.stringify(action) } : {}),
  });
  const login = (email, secret, origin = url) => app('/auth/login', {
    method: 'POST', headers: { origin }, body: new URLSearchParams({ email, password: secret }),
  });

  try {
    cli(['create-user', adminEmail, '기관 관리자'], password + '\n');
    cli(['create-user', workerEmail, '직원'], password + '\n');
    await start();

    assert.equal((await app('/')).headers.get('location'), '/office/index.html');
    assert.match(await (await app('/office/index.html')).text(), /기관 업무공간/);
    assert.match(await (await app('/demo/index.html')).text(), /bokjion-demo\.vercel\.app/);
    assert.match(await (await app('/auth/login')).text(), /\/brand\/dawith-ci\.webp/);
    assert.match(await (await app('/brand/guide.html')).text(), /복지온 사용 안내/);
    const logo = await app('/brand/dawith-ci.webp');
    assert.equal(logo.headers.get('Content-Type'), 'image/webp');
    assert.equal(Buffer.from(await logo.arrayBuffer()).subarray(8, 12).toString(), 'WEBP');
    assert.equal((await app('/office/office.js')).status, 200);
    const font = await app('/demo/fonts/noto-kr-Regular.woff', { method: 'HEAD' });
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('Content-Type'), 'font/woff');
    assert.equal((await app('/selfhost/001-auth.sql')).status, 404);
    assert.equal((await app('/signin-with-chatgpt?return_to=https://elsewhere.invalid')).headers.get('location'), '/auth/login');
    assert.equal(await pastRequest(port, '/api/office', { Host: 'elsewhere.invalid' }), 400);
    assert.equal((await app('/api/office', {
      headers: { 'x-user-email': adminEmail, 'x-forwarded-user': adminEmail, 'x-forwarded-host': 'elsewhere.invalid' },
    })).status, 401);
    assert.equal((await login(adminEmail, password, 'https://other.invalid')).status, 403);
    assert.equal((await login(adminEmail, 'bad test secret phrase')).status, 401);
    const adminLogin = await login(adminEmail, password);
    assert.equal(adminLogin.status, 303);
    assert.equal(adminLogin.headers.get('location'), '/office/index.html');
    const cookieHeader = adminLogin.headers.get('set-cookie');
    assert.match(cookieHeader, /^bokjion_local=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800$/);
    const admin = cookieHeader.split(';')[0];
    assert.equal((await api(admin, '', { action: 'create_org', name: 'Blocked' }, 'https://other.invalid')).status, 403);
    const created = await api(admin, '', { action: 'create_org', name: '복지기관' });
    assert.equal(created.status, 201);
    const { id: org } = await created.json();
    assert.equal((await api(admin, org, { action: 'invite', role: 'staff', email: workerEmail })).status, 200);

    const worker = (await login(workerEmail, password)).headers.get('set-cookie').split(';')[0];
    assert.equal((await api(worker, org)).status, 403);
    assert.equal((await (await api(worker)).json()).invitations[0].org_id, org);
    assert.equal((await api(worker, org, { action: 'join' })).status, 200);
    assert.equal((await (await api(worker, org)).json()).role, 'staff');
    assert.equal((await api(worker, org, { action: 'backup_export' })).status, 403);
    const {id: draftId} = await (await api(worker, org, { action: 'create_draft' })).json();
    const attachmentPath = '/api/office?' + new URLSearchParams({org,document:draftId}).toString();
    const source = '서버 저장 원본';
    const uploaded = await app(attachmentPath + '&attachment=upload&filename=' + encodeURIComponent('원본.txt'), {
      method:'POST',headers:{cookie:worker,origin:url,'Content-Type':'application/octet-stream'},body:source
    });
    assert.equal(uploaded.status,201);
    const {attachment} = await uploaded.json();
    const downloadPath=attachmentPath+'&attachment=download&id='+attachment.id;
    const file=await app(downloadPath,{headers:{cookie:worker}});
    assert.equal(file.status,200);
    assert.equal(await file.text(),source);
    assert.match(file.headers.get('content-disposition'),/^attachment;/);
    assert.equal((await app(downloadPath,{headers:{cookie:admin}})).status,404);
    assert.equal((await app(downloadPath)).status,401);
    assert.equal((await app(attachmentPath + '&attachment=upload&filename=big.txt',{
      method:'POST',headers:{cookie:worker,origin:url,'Content-Type':'application/octet-stream'},
      body:'x'.repeat(5*1024*1024+1)
    })).status,413);
    const stage = 'staged-' + 'a'.repeat(32), staged = new URLSearchParams({ org, attachment: 'upload', document: stage, filename: '진단서.png' });
    const sent = await app('/api/office?' + staged, { method: 'POST', headers: { cookie: worker, origin: url, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]) });
    assert.equal(sent.status, 201);
    const adminId = (await (await api(admin, org)).json()).user.id;
    const sick = await api(worker, org, { action: 'hr_submit', type: 'leave', leaveType: 'sick', workDate: '2027-03-08', endDate: '2027-03-09', reason: '병원', approvers: [adminId], files: { stage, count: 1 } });
    assert.equal(sick.status, 201);
    const sickFiles = await app('/api/office?' + new URLSearchParams({ org, attachment: 'list', document: (await sick.json()).id }), { headers: { cookie: admin } });
    assert.deepEqual((await sickFiles.json()).attachments.map(x => x.filename), ['진단서.png']);
    const backup = await api(admin, org, { action: 'backup_export' });
    assert.equal(backup.status, 200);
    assert.equal((await backup.json()).tables.members.length, 2);

    assert.equal((await app('/auth/logout', { headers: { cookie: worker } })).status, 200);
    assert.equal((await api(worker, org)).status, 200);
    assert.equal((await app('/auth/logout', {
      method: 'POST', headers: { origin: 'https://other.invalid', cookie: worker }, body: new URLSearchParams(),
    })).status, 403);
    const logout = await app('/auth/logout', {
      method: 'POST', headers: { origin: url, cookie: worker }, body: new URLSearchParams(),
    });
    assert.equal(logout.status, 303);
    assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
    assert.equal((await api(worker)).status, 401);

    await stop();
    await start();
    assert.equal((await (await api(admin, org)).json()).organization.name, '복지기관');

    cli(['reset-password', adminEmail], newPassword + '\n');
    assert.equal((await api(admin)).status, 401);
    assert.equal((await login(adminEmail, password)).status, 401);
    const renewed = (await login(adminEmail, newPassword)).headers.get('set-cookie').split(';')[0];
    assert.equal((await (await api(renewed, org)).json()).role, 'admin');
    assert.equal((await app('/api/office', {
      method: 'POST', headers: { cookie: renewed, origin: url, 'Content-Type': 'application/json' },
      body: 'x'.repeat(200_001),
    })).status, 413);
  } finally {
    if (server?.listening) await stop();
    await rm(root, { recursive: true, force: true });
  }
});

test('reverse proxy mode accepts only the configured public host and sets Secure cookies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'welfare-proxy-'));
  const path = join(root, 'office.sqlite');
  let server;
  try {
    execFileSync(process.execPath, ['selfhost/cli.mjs', 'create-user', adminEmail, '관리자'], {
      env: { ...process.env, WELFARE_DB: path }, input: password + '\n', stdio: ['pipe', 'pipe', 'pipe'],
    });
    const instance = await startServer({ path, port: 0, publicOrigin: 'https://office.example.org' });
    server = instance.server;
    assert.equal(await pastRequest(instance.port, '/auth/login', { Host: '127.0.0.1:' + instance.port }), 400);
    const form = new URLSearchParams({ email: adminEmail, password }).toString();
    const response = await new Promise((resolve, reject) => {
      const req = request({
        port: instance.port, host: '127.0.0.1', path: '/auth/login', method: 'POST',
        headers: {
          Host: 'office.example.org', Origin: instance.url, 'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(form),
        },
      }, res => {
        res.resume();
        res.on('end', () => resolve(res));
      });
      req.on('error', reject);
      req.end(form);
    });
    assert.equal(response.statusCode, 303);
    assert.match(response.headers['set-cookie'][0], /^__Host-bokjion=.*; Secure;/);
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
