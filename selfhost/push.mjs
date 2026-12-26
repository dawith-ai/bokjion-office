// 화면을 닫아도 오는 알림(Web Push). 직원이 켠 기기에만, 브라우저 회사의 알림 서버를 거쳐 보낸다.
// 보내는 내용은 "결재할 문서가 왔습니다"처럼 종류와 건수뿐이고, 제목이나 이름은 넣지 않는다. 내용은 RFC 8291로 암호화한다.
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';

const b64 = x => Buffer.from(x).toString('base64url'), raw = x => Buffer.from(x, 'base64url');
// 서버가 아무 주소로나 요청하지 않게 알려진 알림 서버만 받는다.
const services = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/;
export function validDevice(x) {
  try {
    const url = new URL(x.endpoint);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && services.test(url.hostname) && x.endpoint.length <= 1000
      && raw(x.keys.p256dh).length === 65 && raw(x.keys.p256dh)[0] === 4 && raw(x.keys.auth).length === 16 ? { endpoint: url.href, p256dh: x.keys.p256dh, auth: x.keys.auth } : null;
  } catch { return null; }
}

// RFC 8291과 RFC 8188 aes128gcm. secret과 salt는 검사할 때만 정해 준다.
export function encrypt(text, device, { secret, salt = randomBytes(16) } = {}) {
  const own = createECDH('prime256v1'), theirs = raw(device.p256dh);
  if (secret) own.setPrivateKey(secret); else own.generateKeys();
  const ours = own.getPublicKey(), derive = (key, salted, info, n) => Buffer.from(hkdfSync('sha256', key, salted, info, n));
  const key = derive(own.computeSecret(theirs), raw(device.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const cipher = createCipheriv('aes-128-gcm', derive(key, salt, 'Content-Encoding: aes128gcm\0', 16), derive(key, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(5); size.writeUInt32BE(4096); size[4] = ours.length;
  return Buffer.concat([salt, size, ours, cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

const day = 86400000;
// 알림 서버에 밝히는 연락처. 모질라와 애플은 https 주소만 받으므로, 공개 주소가 없는 서버는 이 프로그램의 주소를 쓴다.
const contact = origin => origin.startsWith('https:') ? origin : 'https://github.com/dawith-ai/bokjion-office';

export function pushService({ sqlite, origin, notices, send = fetch, now = Date.now }) {
  // 서버 신분을 증명하는 열쇠(VAPID). 처음 쓸 때 한 번 만든다.
  const keys = () => {
    let row = sqlite.prepare('SELECT public_key,private_key FROM selfhost_push_keys').get();
    if (!row) {
      const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = privateKey.export({ format: 'jwk' });
      sqlite.prepare('INSERT OR IGNORE INTO selfhost_push_keys(id,public_key,private_key) VALUES(1,?,?)').run(b64(Buffer.concat([Buffer.from([4]), raw(jwk.x), raw(jwk.y)])), privateKey.export({ type: 'pkcs8', format: 'pem' }));
      row = sqlite.prepare('SELECT public_key,private_key FROM selfhost_push_keys').get();
    }
    return row;
  };
  const identity = endpoint => {
    const { public_key, private_key } = keys(), part = x => b64(JSON.stringify(x));
    const body = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(now() / 1000) + 12 * 3600, sub: contact(origin()) });
    return `vapid t=${body}.${b64(sign('sha256', Buffer.from(body), { key: createPrivateKey(private_key), dsaEncoding: 'ieee-p1363' }))}, k=${public_key}`;
  };
  const drop = endpoint => sqlite.prepare('DELETE FROM selfhost_push_devices WHERE endpoint=?').run(endpoint);
  const waits = new Map();
  let running = null, timer = null, stopped = false;

  async function deliver(device, items) {
    const kinds = items.map(x => x.kind), body = encrypt(JSON.stringify({ kind: kinds[0], count: kinds.length }), device);
    const res = await send(device.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), body,
      headers: { Authorization: identity(device.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' } });
    void res.body?.cancel?.();
    // 브라우저가 지운 기기다. 다시 보내지 않는다.
    if (stopped) return false;
    if (res.status === 404 || res.status === 410) { drop(device.endpoint); return true; }
    if (res.ok) return true;
    console.error('Push refused:', new URL(device.endpoint).hostname, res.status);
    // 형식이나 열쇠가 틀린 요청은 다시 보내도 같다. 넘어간다.
    if (res.status >= 400 && res.status < 500 && res.status !== 429) return true;
    // 바쁘다는 답이면 알려 준 만큼, 없으면 5분 쉬었다가 다시 보낸다.
    waits.set(device.endpoint, now() + Math.min(Math.max(Number(res.headers.get('retry-after')) || 300, 60), 3600) * 1000);
    return false;
  }
  async function run() {
    const at = now(), devices = sqlite.prepare('SELECT d.*,a.email,a.name FROM selfhost_push_devices d JOIN selfhost_accounts a ON a.id=d.account_id').all();
    // 저장이 조금 늦게 끝난 소식을 놓치지 않게 5초 앞까지만 보고, 거기부터 다음에 이어 본다.
    const until = new Date(at - 5000).toISOString(), news = new Map();
    for (const device of devices) {
      if (stopped) return;
      // 30일 동안 복지온을 열지 않은 기기는 쓰지 않는 것으로 본다.
      if (device.seen_at < at - 30 * day) { drop(device.endpoint); continue; }
      const since = new Date(Math.max(Date.parse(device.since), at - day)).toISOString(), key = device.account_id + since;
      if (since >= until || waits.get(device.endpoint) > at) continue;
      waits.delete(device.endpoint);
      try {
        if (!news.has(key)) news.set(key, (await notices({ id: device.account_id, email: device.email, name: device.name }, since)).filter(x => x.at <= until));
        const items = news.get(key);
        const done = !items.length || await deliver(device, items);
        if (stopped) return;
        if (done) sqlite.prepare('UPDATE selfhost_push_devices SET since=? WHERE endpoint=?').run(until, device.endpoint);
      } catch { /* 인터넷이 끊겼으면 다음 차례에 다시 보낸다. */ }
    }
  }
  const tick = () => running ??= run().catch(e => console.error('Push failed:', e?.name)).finally(() => { running = null; });
  return {
    status: () => ({ key: keys().public_key }),
    // 화면을 열 때마다 다시 등록해 로그인과 마지막으로 연 때를 맞춘다.
    save(user, session, device) {
      const count = sqlite.prepare('SELECT count(*) n FROM selfhost_push_devices WHERE account_id=? AND endpoint<>?').get(user.id, device.endpoint).n;
      if (count >= 10) sqlite.prepare('DELETE FROM selfhost_push_devices WHERE endpoint=(SELECT endpoint FROM selfhost_push_devices WHERE account_id=? AND endpoint<>? ORDER BY seen_at LIMIT 1)').run(user.id, device.endpoint);
      sqlite.prepare(`INSERT INTO selfhost_push_devices(endpoint,account_id,session,p256dh,auth,since,seen_at) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(endpoint) DO UPDATE SET since=CASE WHEN account_id=excluded.account_id THEN since ELSE excluded.since END,account_id=excluded.account_id,session=excluded.session,p256dh=excluded.p256dh,auth=excluded.auth,seen_at=excluded.seen_at`)
        .run(device.endpoint, user.id, session, device.p256dh, device.auth, new Date(now()).toISOString(), now());
    },
    remove: (user, endpoint) => sqlite.prepare('DELETE FROM selfhost_push_devices WHERE endpoint=? AND account_id=?').run(String(endpoint), user.id),
    tick,
    start(ms = 60000) { timer = setInterval(tick, ms); timer.unref?.(); },
    stop() { stopped = true; clearInterval(timer); },
  };
}
