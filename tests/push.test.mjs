import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRecoveryBackup, restoreRecoveryBackup } from '../selfhost/recovery.mjs';
import { startServer } from '../selfhost/server.mjs';
import { openDatabase } from '../selfhost/database.mjs';
import { encrypt, pushService, validDevice } from '../selfhost/push.mjs';

const raw = x => Buffer.from(x, 'base64url'), endpoint = 'https://fcm.googleapis.com/fcm/send/';
function phone(id) {
  const own = createECDH('prime256v1'); own.generateKeys(); const auth = randomBytes(16), p256dh = own.getPublicKey();
  const open = body => {
    const salt = body.subarray(0, 16), theirs = body.subarray(21, 86), derive = (k, s, i, n) => Buffer.from(hkdfSync('sha256', k, s, i, n));
    const key = derive(own.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, theirs]), 32), d = createDecipheriv('aes-128-gcm', derive(key, salt, 'Content-Encoding: aes128gcm\0', 16), derive(key, salt, 'Content-Encoding: nonce\0', 12));
    d.setAuthTag(body.subarray(-16)); const text = Buffer.concat([d.update(body.subarray(86, -16)), d.final()]); assert.equal(text.at(-1), 2); return JSON.parse(text.subarray(0, -1));
  };
  return { endpoint: endpoint + id, keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') }, open };
}

test('encryption matches the RFC 8291 example', () => {
  const body = encrypt('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { secret: raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: raw('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(body.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('only known push services are accepted', () => {
  const good = phone('x');
  assert.ok(validDevice(good));
  for (const url of ['https://updates.push.services.mozilla.com/wpush/v2/a', 'https://web.push.apple.com/a', 'https://wns2-pn1p.notify.windows.com/w/?token=a']) assert.ok(validDevice({ ...good, endpoint: url }), url);
  for (const url of ['http://fcm.googleapis.com/a', 'https://fcm.googleapis.com:8443/a', 'https://127.0.0.1/a', 'https://fcm.googleapis.com.evil.example/a', 'https://evil.example/fcm.googleapis.com', 'https://a@fcm.googleapis.com/a', 'file:///etc/passwd', 'x']) assert.equal(validDevice({ ...good, endpoint: url }), null, url);
  assert.equal(validDevice({ ...good, keys: { ...good.keys, auth: 'AA' } }), null); assert.equal(validDevice(null), null); assert.equal(validDevice({ endpoint: good.endpoint }), null);
});

function service(t) {
  const sqlite = openDatabase(':memory:'); t.after(() => sqlite.close());
  for (const id of ['a', 'b']) sqlite.prepare("INSERT INTO selfhost_accounts VALUES(?,?,?,x'00',x'00')").run(id, id + '@example.org', id);
  const state = { at: Date.now(), items: { a: [], b: [] }, sent: [], reply: () => new Response(null, { status: 201 }) };
  const push = pushService({ sqlite, origin: () => 'https://office.example.org', now: () => state.at, notices: async (user, since) => state.items[user.id].filter(x => x.at > since), send: async (url, init) => { state.sent.push({ url, ...init }); return state.reply(url); } });
  return { sqlite, state, push, news: (id, kind) => state.items[id].push({ kind, title: '비밀 제목', at: new Date(state.at).toISOString() }), later: ms => { state.at += ms; return push.tick(); }, rows: () => sqlite.prepare('SELECT endpoint,account_id FROM selfhost_push_devices ORDER BY endpoint').all().map(x => x.endpoint.slice(endpoint.length) + x.account_id) };
}

test('each piece of news reaches its owner once, encrypted and signed, without titles', async t => {
  const s = service(t), one = phone('1'), two = phone('2');
  s.push.save({ id: 'a' }, null, validDevice(one)); s.push.save({ id: 'b' }, null, validDevice(two));
  await s.later(60000); assert.equal(s.state.sent.length, 0);
  s.news('a', 'turn'); s.news('a', 'shared'); await s.later(1000); assert.equal(s.state.sent.length, 0, '막 저장한 소식은 다음 차례에 보낸다');
  await s.later(60000); await s.later(60000); assert.equal(s.state.sent.length, 1);
  const [m] = s.state.sent; assert.equal(m.url, one.endpoint); assert.equal(m.redirect, 'manual'); assert.deepEqual(one.open(m.body), { kind: 'turn', count: 2 }); assert.throws(() => two.open(m.body));
  const [, head, claim, seal, key] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(m.headers.Authorization), claims = JSON.parse(raw(claim)), pub = raw(key);
  assert.equal(claims.aud, 'https://fcm.googleapis.com'); assert.equal(claims.sub, 'https://office.example.org'); assert.ok(claims.exp * 1000 - s.state.at <= 86400000); assert.equal(key, s.push.status().key);
  assert.ok(verify('sha256', Buffer.from(head + '.' + claim), { key: createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, raw(seal)));
});

test('a busy or broken line retries, a deleted device is forgotten', async t => {
  const s = service(t); s.push.save({ id: 'a' }, null, validDevice(phone('1'))); s.state.at += 1000; s.news('a', 'turn');
  s.state.reply = () => new Response(null, { status: 503 }); await s.later(60000); await s.later(60000); assert.equal(s.state.sent.length, 1, '바쁘다는 답에는 5분 쉰다'); s.state.at += 240000;
  s.state.reply = () => { throw new TypeError('offline'); }; await s.later(60000);
  s.state.reply = () => new Response(null, { status: 201 }); await s.later(60000); await s.later(60000); assert.equal(s.state.sent.length, 3);
  s.news('a', 'turn'); s.state.reply = () => new Response(null, { status: 400 }); await s.later(60000); await s.later(60000); assert.equal(s.state.sent.length, 4, '틀린 요청은 되풀이하지 않는다');
  s.news('a', 'turn'); s.state.reply = () => new Response(null, { status: 410 }); await s.later(60000); assert.deepEqual(s.rows(), []);
});

test('devices follow the login: moving, limits, logout and long silence', async t => {
  const s = service(t), session = Buffer.from('s1'), one = validDevice(phone('1')), login = (id, ms) => s.sqlite.prepare('INSERT INTO selfhost_sessions VALUES(?,?,?)').run(id, 'a', Date.now() + ms);
  s.push.save({ id: 'a' }, null, one); s.news('a', 'turn'); s.push.save({ id: 'b' }, null, one); await s.later(60000); assert.equal(s.state.sent.length, 0, '다른 사람이 쓰는 기기로 앞사람 소식을 보내지 않는다'); assert.deepEqual(s.rows(), ['1b']);
  s.push.remove({ id: 'a' }, one.endpoint); assert.deepEqual(s.rows(), ['1b']); s.push.remove({ id: 'b' }, one.endpoint); assert.deepEqual(s.rows(), []);
  login(session, 3600000); s.push.save({ id: 'a' }, session, one); s.sqlite.prepare('DELETE FROM selfhost_sessions WHERE token_hash=?').run(session); assert.deepEqual(s.rows(), [], '로그아웃하면 멈춘다');
  login(session, -1000); s.push.save({ id: 'a' }, session, one); s.sqlite.prepare('DELETE FROM selfhost_sessions WHERE token_hash=?').run(session); assert.deepEqual(s.rows(), ['1a'], '시간이 지나 끝난 로그인은 알림을 끄지 않는다');
  s.push.save({ id: 'b' }, null, validDevice(phone('2'))); s.sqlite.prepare("UPDATE selfhost_accounts SET password_hash=x'01' WHERE id='a'").run(); assert.deepEqual(s.rows(), ['2b'], '비밀번호를 바꾸면 로그인이 끝난 기기까지 멈춘다'); s.push.remove({ id: 'b' }, endpoint + '2');
  for (let i = 0; i < 12; i++) { s.state.at += 1000; s.push.save({ id: 'a' }, null, validDevice(phone('m' + String(i).padStart(2, '0')))); }
  assert.equal(s.rows().length, 10); assert.ok(!s.rows().includes('1a'));
  await s.later(31 * 86400000); assert.deepEqual(s.rows(), []);
});

test('a server without a public address names the project, and a restored copy forgets devices', async t => {
  const s = service(t), sent = []; s.push.save({ id: 'a' }, null, validDevice(phone('1'))); s.state.at += 1000; s.news('a', 'turn'); s.state.at += 60000;
  await pushService({ sqlite: s.sqlite, origin: () => 'http://127.0.0.1:8787', now: () => s.state.at, notices: async () => s.state.items.a, send: async (url, init) => { sent.push(init); return new Response(null, { status: 201 }); } }).tick();
  assert.equal(JSON.parse(raw(sent[0].headers.Authorization.split('.')[1])).sub, 'https://github.com/dawith-ai/bokjion-office');
  const root = mkdtempSync(join(tmpdir(), 'bokjion-push-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const [live, saved, restored] = ['live', 'saved', 'restored'].map(x => join(root, x + '.sqlite')), db = openDatabase(live);
  db.prepare("INSERT INTO selfhost_accounts VALUES('a','a@example.org','a',x'00',x'00')").run(); pushService({ sqlite: db }).save({ id: 'a' }, null, validDevice(phone('1'))); db.close();
  await createRecoveryBackup(live, saved); await restoreRecoveryBackup(saved, restored);
  const count = path => { const x = openDatabase(path), n = x.prepare('SELECT count(*) n FROM selfhost_push_devices').get().n; x.close(); return n; }; assert.deepEqual([count(saved), count(restored)], [1, 0]);
});

test('the server registers a device only for its signed-in owner', async t => {
  const running = await startServer({ path: ':memory:', port: 0 }), { url } = running; t.after(() => new Promise(done => running.server.close(done)));
  const push = (cookie, body, origin = url) => fetch(url + '/auth/push', body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await push('')).status, 401); assert.equal((await push('', {})).status, 401);
  const form = new URLSearchParams({ code: running.setupCode, org: '기관', email: 'a@example.org', name: '관리자', password: 'long enough secret 1', password2: 'long enough secret 1' });
  const cookie = (await fetch(url + '/auth/setup', { method: 'POST', redirect: 'manual', headers: { origin: url }, body: form })).headers.get('set-cookie').split(';')[0];
  assert.match((await (await push(cookie)).json()).key, /^B[\w-]{86}$/);
  const { endpoint, keys } = phone('1'), user = (await (await fetch(url + '/api/office', { headers: { cookie } })).json()).user.id;
  assert.equal((await push(cookie, { user: '앞사람', device: { endpoint, keys } })).status, 409, '앞사람이 열어 둔 화면은 등록하지 못한다');
  assert.equal((await push(cookie, { user, device: { endpoint, keys } })).status, 200); assert.equal((await push(cookie, { user, device: { endpoint: 'https://127.0.0.1/', keys } })).status, 400);
  assert.equal((await push(cookie, { user, device: { endpoint, keys } }, 'https://other.invalid')).status, 403); assert.equal((await push(cookie, { remove: endpoint })).status, 200);
});
