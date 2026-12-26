// 처음 쓰는 기관이 실제로 막혔던 곳. 진짜 서버를 거쳐 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAccount } from '../selfhost/auth.mjs';
import { startServer } from '../selfhost/server.mjs';
import { openDatabase } from '../selfhost/database.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const password = 'long enough secret 1', koreaDay = n => new Date(Date.now() + 324e5 + n * 864e5).toISOString().slice(0, 10);
async function office(t, people) {
  const root = mkdtempSync(join(tmpdir(), 'bokjion-first-')), path = join(root, 'o.sqlite'), db = openDatabase(path);
  const running = await startServer({ path, port: 0 }), { url } = running;
  t.after(async () => { await new Promise(done => running.server.close(done)); db.close(); rmSync(root, { recursive: true, force: true }); });
  const post = (at, body) => fetch(url + at, { method: 'POST', redirect: 'manual', headers: { origin: url }, body: new URLSearchParams(body) });
  const cookies = {}, ids = {};
  const setup = await post('/auth/setup', { code: running.setupCode, org: '햇살', email: 'boss@example.org', name: '관리자', password, password2: password });
  cookies.boss = setup.headers.get('set-cookie').split(';')[0];
  const call = async (who, body, status = 200, org = office.org) => {
    const res = await fetch(url + '/api/office' + (org ? '?org=' + org : ''), body ? { method: 'POST', headers: { cookie: cookies[who], origin: url, 'content-type': 'application/json' }, body: JSON.stringify(body) } : { headers: { cookie: cookies[who] } }), data = await res.json();
    assert.equal(res.status, status, JSON.stringify([who, body, data])); return data;
  };
  const org = (await call('boss', null, 200, '')).organizations[0].id; office.org = org;
  for (const [who, role] of Object.entries(people)) {
    await createAccount(db, who + '@example.org', who, password);
    cookies[who] = (await post('/auth/login', { email: who + '@example.org', password })).headers.get('set-cookie').split(';')[0];
    await call('boss', { action: 'invite', email: who + '@example.org', role }); await call(who, { action: 'join' });
  }
  for (const who of Object.keys(cookies)) ids[who] = (await call(who)).user.id;
  return { url, post, call, ids, cookies };
}

test('an empty server opens the first setup, and a failed form keeps what was typed', async t => {
  const running = await startServer({ path: ':memory:', port: 0 }), { url } = running; t.after(() => new Promise(done => running.server.close(done)));
  const go = async at => (await fetch(url + at, { redirect: 'manual' })).headers.get('location');
  for (const at of ['/', '/office/', '/office/index.html']) assert.equal(await go(at), '/auth/setup');
  const post = (at, body) => fetch(url + at, { method: 'POST', redirect: 'manual', headers: { origin: url }, body: new URLSearchParams(body) });
  const form = { code: running.setupCode, org: '햇살', email: 'a@example.org', name: '이', password, password2: 'other' };
  assert.match(await (await post('/auth/setup', form)).text(), new RegExp('value="' + running.setupCode + '"'));
  await post('/auth/setup', { ...form, password2: password }); assert.equal(await go('/'), '/office/index.html');
  const wrong = await (await post('/auth/login', { email: 'a@example.org"><b>', password: 'x' })).text();
  assert.match(wrong, /value="a@example\.org&quot;&gt;&lt;b&gt;"/); assert.match(wrong, /비밀번호를 잊으셨나요/);
});

test('overtime can be filed after the work, says so, and leads to a report', async t => {
  const { call, ids } = await office(t, { worker: 'staff' }), day = koreaDay(-3), ask = { action: 'hr_submit', type: 'overtime', start: '18:00', end: '20:00', breakMinutes: 0, reason: '급한 일', approvers: [ids.boss] };
  const { id } = await call('worker', { ...ask, workDate: day }, 201), doc = (await call('worker')).documents.find(x => x.id === id);
  assert.match(doc.body, /근무를 마친 뒤에 올린 신청입니다\.\n급한 일$/);
  assert.match((await call('worker', { ...ask, workDate: koreaDay(-40) }, 400)).error, /31일/);
  await call('boss', { action: 'approve', id, version: 1 });
  const row = (await call('worker')).modules.hr.find(x => x.doc_id === id);
  await call('worker', { ...ask, type: 'report', workDate: day, parentId: row.id }, 201);
  const later = await call('worker', { ...ask, workDate: koreaDay(3) }, 201); assert.doesNotMatch((await call('worker')).documents.find(x => x.id === later.id).body, /마친 뒤에/);
});

test('leave without an allowance says what to do', async t => {
  const { call, ids } = await office(t, { worker: 'staff' }), day = koreaDay(7), ask = { action: 'hr_submit', type: 'leave', workDate: day, start: '09:00', end: '18:00', breakMinutes: 60, reason: '쉼', approvers: [ids.boss] };
  assert.match((await call('worker', ask, 409)).error, /연차가 등록되지 않았습니다.*관리자/);
  await call('boss', { action: 'hr_allocate', userId: ids.worker, year: Number(day.slice(0, 4)), minutes: 60, reason: '설정', version: 0 });
  assert.match((await call('worker', ask, 409)).error, /남은 연차가 모자라거나/);
});

test('a facility preset keeps the menus when asked, and its form prints only what was written', async t => {
  const { call, ids } = await office(t, { chief: 'manager', mid: 'manager', worker: 'staff' });
  await call('boss', { action: 'org_settings_import_apply', presetId: 'residential', parts: ['settings', 'templates'], slotMap: {}, version: 0, keepMenus: true });
  let at = await call('boss'); assert.deepEqual(at.orgSettings.settings?.modules ?? at.orgSettings.modules, { budget: true, accounting: true, performance: true, hr: true });
  const version = at.orgSettings.version, set = at.orgSettings.settings ?? at.orgSettings;
  assert.ok(at.adminSettings.templates.every(x => x.approvers.includes(ids.boss)));
  await call('boss', { action: 'org_settings_save', section: 'approval', value: { ...set.approval, headUserId: ids.chief }, version, swapHead: true });
  at = await call('worker'); const form = at.adminSettings.templates.find(x => x.name === '물품 구입 요청서'); assert.deepEqual(form.approvers, [ids.chief]);
  const values = Object.fromEntries(form.fields.map(f => [f.id, f.label.startsWith('예상') ? '1230000' : f.label === '수량' ? '3000' : f.type === 'date' ? '' : f.label === '사유' ? '떨어짐' : '화장지']));
  const { id } = await call('worker', { action: 'admin_template_submit', templateId: form.id, version: form.version, title: '화장지', body: form.body, fieldValues: values }, 201);
  const { body } = (await call('worker')).documents.find(x => x.id === id);
  assert.match(body, /1,230,000원/); assert.match(body, /<td>3000<\/td>/); assert.equal(body.match(/<table/g).length, 1, '빈 표는 남기지 않는다'); assert.doesNotMatch(body, /적습니다/);
  // 새 기관장이 앞 순서에도 있던 양식은 최종 결재 자리를 새 기관장이 잇는다.
  const line = [ids.boss, ids.mid, ids.chief];
  await call('boss', { action: 'admin_template_save', id: form.id, version: form.version, name: form.name, title: form.title, kind: form.kind, body: form.body, approvers: line, fields: form.fields });
  at = await call('boss'); await call('boss', { action: 'org_settings_save', section: 'approval', value: { ...set.approval, headUserId: ids.boss }, version: at.orgSettings.version, swapHead: true });
  assert.deepEqual((await call('boss')).adminSettings.templates.find(x => x.id === form.id).approvers, [ids.mid, ids.boss]);
});
